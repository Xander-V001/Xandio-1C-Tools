using System.Text;
using System.Text.Json;
using OneCUpdater;
Console.OutputEncoding = new UTF8Encoding(false);
try
{
    if (args.Length != 1 || !Path.IsPathFullyQualified(args[0]))
        throw new ArgumentException("Укажите абсолютный путь к папке файловой базы.");
    var names = await FileInfobaseUserReader.GetUsersAsync(args[0]);
    Console.WriteLine(JsonSerializer.Serialize(new { success = true, users = names }));
}
catch (Exception ex)
{
    Console.WriteLine(JsonSerializer.Serialize(new { success = false, error = ex.Message }));
    Environment.ExitCode = 1;
}
