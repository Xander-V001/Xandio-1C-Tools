using System.Buffers.Binary;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;

namespace OneCUpdater;

/// <summary>
/// Read-only reader for the public-facing Name column of the V8USERS table in a file infobase.
/// Only the documented 8.2.14 / 8.3.8 binary layouts are recognized.
/// No passwords, hashes, BLOB user data or other tables are returned.
/// File format algorithm adapted from Infactum/onec_dtools (MIT license).
/// See THIRD_PARTY_NOTICES.md. On an unknown layout we FAIL CLOSED.
/// </summary>
internal static class FileInfobaseUserReader
{
    private const int MaxUsers = 20_000;
    private const int MaxTables = 50_000;
    private const int MaxMetadataBytes = 64 * 1024 * 1024;
    private static readonly Regex FieldRegex = new(
        "\\{\"(\\w+)\",\"(\\w+)\",(\\d+),(\\d+),(\\d+),\"(\\w+)\"\\}",
        RegexOptions.Compiled | RegexOptions.CultureInvariant);

    public static Task<IReadOnlyList<string>> GetUsersAsync(string databasePath) =>
        Task.Run(() => ReadUsers(databasePath));

    private static IReadOnlyList<string> ReadUsers(string folder)
    {
        string file = Path.Combine(folder, "1Cv8.1CD");
        if (!File.Exists(file))
            throw new FileNotFoundException("Не найден файл файловой базы 1Cv8.1CD.", file);

        // FileShare.ReadWrite: never acquire a write handle or create files in the infobase.
        using var stream = new FileStream(file, FileMode.Open, FileAccess.Read,
            FileShare.ReadWrite | FileShare.Delete, 65536, FileOptions.RandomAccess);
        if (stream.Length < 8192)
            throw new InvalidDataException("Файл базы слишком мал для таблицы пользователей.");

        long originalLength = stream.Length;
        DateTime originalModified = File.GetLastWriteTimeUtc(file);
        using var br = new BinaryReader(stream, Encoding.UTF8, leaveOpen: true);
        string signature = Encoding.ASCII.GetString(ReadExactly(br, 8));
        if (signature != "1CDBMSV8")
            throw new NotSupportedException("Неизвестная сигнатура файловой базы 1С.");

        byte[] versionBytes = ReadExactly(br, 4);
        string version = string.Join(".", versionBytes);
        bool modern = version == "8.3.8.0";
        if (!modern && version != "8.2.14.0")
            throw new NotSupportedException($"Формат файловой базы {version} пока не поддерживается прямым чтением V8USERS.");

        _ = br.ReadUInt32(); // total pages (advisory only)
        _ = br.ReadInt32();
        int pageSize = modern ? checked((int)br.ReadUInt32()) : 4096;
        if (pageSize < 4096 || pageSize > 65536 || (pageSize & (pageSize - 1)) != 0)
            throw new InvalidDataException("Недопустимый размер страницы файловой базы.");

        var db = new Reader(br, stream, modern, pageSize);
        byte[] root;
        if (modern)
            root = db.ReadBlob(2, 1, MaxMetadataBytes);
        else
            root = db.ReadObject(2, MaxMetadataBytes);

        if (root.Length < 36)
            throw new InvalidDataException("Служебный объект базы повреждён.");
        int tableCount = BinaryPrimitives.ReadInt32LittleEndian(root.AsSpan(32, 4));
        if (tableCount < 0 || tableCount > MaxTables || root.Length < 36L + 4L * tableCount)
            throw new InvalidDataException("Некорректное количество таблиц в базе.");

        string? usersDescription = null;
        for (int i = 0; i < tableCount; i++)
        {
            int offset = BinaryPrimitives.ReadInt32LittleEndian(root.AsSpan(36 + i * 4, 4));
            if (offset <= 0)
                throw new InvalidDataException("Некорректное смещение описания таблицы.");

            string description = modern
                ? Encoding.UTF8.GetString(db.ReadBlob(2, offset, MaxMetadataBytes))
                : Encoding.Unicode.GetString(db.ReadObject(offset, MaxMetadataBytes)).TrimStart('\uFEFF');

            if (description.StartsWith("{\"V8USERS\"", StringComparison.OrdinalIgnoreCase))
            {
                usersDescription = description;
                break;
            }
        }

        if (usersDescription is null)
            throw new InvalidDataException("Таблица V8USERS в файле базы не найдена.");

        TableLayout table = ParseUsersTable(usersDescription);
        if (table.DataPage <= 0)
            throw new InvalidDataException("У таблицы пользователей отсутствует объект данных.");

        byte[] rows = db.ReadObject(table.DataPage, 32 * 1024 * 1024);
        if (rows.Length % table.RowLength != 0)
            throw new InvalidDataException("Размер таблицы V8USERS не кратен размеру строки.");

        int rowCount = rows.Length / table.RowLength;
        if (rowCount > MaxUsers)
            throw new InvalidDataException("Слишком много строк V8USERS; файл не будет обрабатываться автоматически.");

        var names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        for (int rowIndex = 0; rowIndex < rowCount; rowIndex++)
        {
            int pos = rowIndex * table.RowLength;
            if (rows[pos] == 1) // Deleted row marker
                continue;

            var name = DecodeName(rows.AsSpan(pos + table.NameOffset, table.NameSize),
                table.NameKind, table.NameNullable);
            if (!string.IsNullOrWhiteSpace(name) && name.Length <= 256 &&
                !name.Any(char.IsControl))
                names.Add(name);
        }

        // Detect concurrent base changes. A backup/locked base is preferable for busy databases.
        if (stream.Length != originalLength || File.GetLastWriteTimeUtc(file) != originalModified)
            throw new IOException("База изменялась во время чтения пользователей. Закройте сеансы и повторите.");

        return names.OrderBy(x => x, StringComparer.CurrentCultureIgnoreCase).ToArray();
    }

    private static TableLayout ParseUsersTable(string text)
    {
        var start = text.IndexOf("{\"Fields\"", StringComparison.OrdinalIgnoreCase);
        var indexes = text.IndexOf("{\"Indexes\"", StringComparison.OrdinalIgnoreCase);
        var files = text.IndexOf("{\"Files\",", StringComparison.OrdinalIgnoreCase);
        if (start < 0 || indexes <= start || files <= indexes)
            throw new InvalidDataException("Неизвестный формат описания V8USERS.");

        string fields = text.Substring(start, indexes - start);
        string filesContent = text[(files + "{\"Files\",".Length)..];
        var dataOffsetMatch = Regex.Match(filesContent, @"^\s*(\d+)\s*,");
        if (!dataOffsetMatch.Success || !int.TryParse(dataOffsetMatch.Groups[1].Value, out int dataPage))
            throw new InvalidDataException("Не определён объект данных V8USERS.");

        int offset = fields.Contains("\"RV\"", StringComparison.Ordinal) ? 17 : 1;
        int nameOffset = -1, nameSize = -1;
        bool nameNullable = false;
        string nameKind = "";
        int fieldCount = 0;
        foreach (Match field in FieldRegex.Matches(fields))
        {
            fieldCount++;
            string name = field.Groups[1].Value;
            string kind = field.Groups[2].Value;
            bool nullable = field.Groups[3].Value == "1";
            int length = int.Parse(field.Groups[4].Value, System.Globalization.CultureInfo.InvariantCulture);
            int size = checked((nullable ? 1 : 0) + FieldSize(kind, length));
            int fieldOffset = kind == "RV" ? 1 : offset;
            if (kind != "RV")
                offset = checked(offset + size);

            if (string.Equals(name, "Name", StringComparison.OrdinalIgnoreCase))
            {
                nameOffset = fieldOffset;
                nameSize = size;
                nameNullable = nullable;
                nameKind = kind;
            }
        }

        if (fieldCount < 2 || nameOffset < 0 || nameSize <= 0 ||
            (nameKind != "NVC" && nameKind != "NC"))
            throw new InvalidDataException("Поле Name отсутствует или имеет неизвестный тип в V8USERS.");

        int rowLength = Math.Max(offset, 5);
        if (rowLength > 64 * 1024 || nameOffset + nameSize > rowLength)
            throw new InvalidDataException("Некорректное расположение поля Name.");

        return new TableLayout(dataPage, rowLength, nameOffset, nameSize, nameNullable, nameKind);
    }

    private static int FieldSize(string kind, int length) => kind switch
    {
        "B" => length,
        "L" => 1,
        "N" => length / 2 + 1,
        "NC" => checked(length * 2),
        "NVC" => checked(length * 2 + 2),
        "RV" => 16,
        "NT" or "I" => 8,
        "DT" => 7,
        _ => throw new NotSupportedException("Неизвестный тип поля таблицы V8USERS: " + kind)
    };

    private static string DecodeName(ReadOnlySpan<byte> bytes, string kind, bool nullable)
    {
        if (nullable)
        {
            if (bytes[0] == 0)
                return "";
            bytes = bytes[1..];
        }

        if (kind == "NVC")
        {
            if (bytes.Length < 2)
                throw new InvalidDataException("Повреждённое строковое поле V8USERS.");
            int length = BinaryPrimitives.ReadUInt16LittleEndian(bytes[..2]);
            if (length > 256 || length * 2 > bytes.Length - 2)
                throw new InvalidDataException("Недопустимая длина имени пользователя.");
            bytes = bytes.Slice(2, length * 2);
        }
        return Encoding.Unicode.GetString(bytes).TrimEnd('\0', ' ');
    }

    private static byte[] ReadExactly(BinaryReader reader, int count)
    {
        var value = reader.ReadBytes(count);
        if (value.Length != count)
            throw new EndOfStreamException("Файловая база усечена.");
        return value;
    }

    private sealed record TableLayout(int DataPage, int RowLength, int NameOffset, int NameSize,
        bool NameNullable, string NameKind);

    private sealed class Reader(BinaryReader br, FileStream file, bool modern, int pageSize)
    {
        public byte[] ReadBlob(int objectPage, int firstChunk, int maxBytes)
        {
            Object obj = OpenObject(objectPage);
            int chunk = firstChunk;
            using var output = new MemoryStream();
            var visited = new HashSet<int>();
            while (chunk != 0)
            {
                if (!visited.Add(chunk))
                    throw new InvalidDataException("Обнаружен цикл в списке блоков BLOB.");
                long byteOffset = (long)chunk * 256;
                if (byteOffset + 256 > obj.Length || output.Length > maxBytes - 250)
                    throw new InvalidDataException("Служебный BLOB базы повреждён или превышает лимит.");

                byte[] data = obj.ReadRange(byteOffset, 256);
                int next = checked((int)BinaryPrimitives.ReadUInt32LittleEndian(data.AsSpan(0, 4)));
                int count = BinaryPrimitives.ReadInt16LittleEndian(data.AsSpan(4, 2));
                if (count < 0 || count > 250)
                    throw new InvalidDataException("Некорректная длина блока BLOB.");
                output.Write(data, 6, count);
                chunk = next;
            }
            return output.ToArray();
        }

        public byte[] ReadObject(int objectPage, int limit)
        {
            var obj = OpenObject(objectPage);
            if (obj.Length > limit)
                throw new NotSupportedException("Служебный объект больше допустимого размера.");
            return obj.ReadRange(0, checked((int)obj.Length));
        }

        private Object OpenObject(int objectPage)
        {
            if (objectPage <= 0)
                throw new InvalidDataException("Некорректный адрес объекта файловой базы.");

            var page = ReadPage(objectPage);
            var pages = new List<int>();
            long length;
            if (modern)
            {
                if (page[0] != 0x1c || page[1] != 0xfd)
                    throw new NotSupportedException("Неизвестный тип внутреннего объекта 1С.");

                ushort level = BinaryPrimitives.ReadUInt16LittleEndian(page.AsSpan(2, 2));
                length = checked((long)BinaryPrimitives.ReadUInt64LittleEndian(page.AsSpan(16, 8)));
                if (length < 0 || length > file.Length)
                    throw new InvalidDataException("Недопустимая длина объекта.");

                int dataPageCount = checked((int)((length + pageSize - 1) / pageSize));
                int pointerCapacity = (pageSize - 24) / 4;
                if (level == 0)
                {
                    if (dataPageCount > pointerCapacity)
                        throw new InvalidDataException("Массив страниц объекта повреждён.");
                    for (int i = 0; i < dataPageCount; i++)
                        pages.Add(checked((int)BinaryPrimitives.ReadUInt32LittleEndian(page.AsSpan(24 + i * 4, 4))));
                }
                else if (level == 1)
                {
                    for (int i = 0; i < pointerCapacity && pages.Count < dataPageCount; i++)
                    {
                        int indexPage = checked((int)BinaryPrimitives.ReadUInt32LittleEndian(page.AsSpan(24 + i * 4, 4)));
                        if (indexPage == 0)
                            break;
                        var pointers = ReadPage(indexPage);
                        for (int p = 0; p + 4 <= pageSize && pages.Count < dataPageCount; p += 4)
                        {
                            int dataPage = checked((int)BinaryPrimitives.ReadUInt32LittleEndian(pointers.AsSpan(p, 4)));
                            if (dataPage == 0)
                                break;
                            pages.Add(dataPage);
                        }
                    }
                }
                else
                    throw new NotSupportedException("Формат многоуровневого объекта 1С пока не поддерживается.");
                if (pages.Count < dataPageCount)
                    throw new InvalidDataException("Страницы объекта данных отсутствуют.");
            }
            else
            {
                if (Encoding.ASCII.GetString(page, 0, 8) != "1CDBOBV8")
                    throw new NotSupportedException("Неизвестный формат объекта старой файловой базы.");
                length = BinaryPrimitives.ReadInt32LittleEndian(page.AsSpan(8, 4));
                if (length < 0 || length > file.Length)
                    throw new InvalidDataException("Недопустимая длина объекта.");

                int blocks = checked((int)((length + pageSize * 1023L - 1) / (pageSize * 1023L)));
                int dataPageCount = checked((int)((length + pageSize - 1) / pageSize));
                for (int i = 0; i < blocks; i++)
                {
                    int indexPage = checked((int)BinaryPrimitives.ReadUInt32LittleEndian(page.AsSpan(24 + i * 4, 4)));
                    var pointers = ReadPage(indexPage);
                    int total = BinaryPrimitives.ReadInt32LittleEndian(pointers.AsSpan(0, 4));
                    if (total < 0 || total > 1023)
                        throw new InvalidDataException("Некорректная таблица страниц 1С.");
                    for (int p = 0; p < total; p++)
                        pages.Add(checked((int)BinaryPrimitives.ReadUInt32LittleEndian(pointers.AsSpan(4 + p * 4, 4))));
                }
                if (pages.Count < dataPageCount)
                    throw new InvalidDataException("Нехватка страниц внутреннего объекта.");
            }
            return new Object(this, pages, length, pageSize);
        }

        private byte[] ReadPage(int pageNumber)
        {
            long offset = (long)pageNumber * pageSize;
            if (pageNumber <= 0 || offset > file.Length - pageSize)
                throw new InvalidDataException("Страница файловой базы за пределами файла.");
            file.Position = offset;
            return ReadExactly(br, pageSize);
        }

        private sealed class Object(Reader owner, List<int> pages, long length, int pageSize)
        {
            public long Length => length;

            public byte[] ReadRange(long offset, int count)
            {
                if (offset < 0 || count < 0 || offset > length - count)
                    throw new InvalidDataException("Чтение за пределами внутреннего объекта.");
                var data = new byte[count];
                int written = 0;
                while (written < count)
                {
                    long at = offset + written;
                    int pageIndex = checked((int)(at / pageSize));
                    int onPage = checked((int)(at % pageSize));
                    int copy = Math.Min(pageSize - onPage, count - written);
                    var page = owner.ReadPage(pages[pageIndex]);
                    Buffer.BlockCopy(page, onPage, data, written, copy);
                    written += copy;
                }
                return data;
            }
        }
    }
}
