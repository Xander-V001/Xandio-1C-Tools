package org.xander.xandio.edt.access;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.lang.reflect.Method;
import java.util.*;
import java.util.concurrent.*;
import org.eclipse.core.resources.*;
import org.eclipse.core.runtime.Platform;
import org.eclipse.emf.ecore.util.EcoreUtil;
import org.osgi.framework.*;
import org.osgi.util.tracker.ServiceTracker;
import com.google.inject.Injector;
import com._1c.g5.v8.dt.platform.services.core.infobases.*;
import com._1c.g5.v8.dt.platform.services.core.runtimes.environments.*;
import com._1c.g5.v8.dt.platform.services.model.*;

public final class Activator implements BundleActivator {
    private static final String TYPE = "com._1c.g5.v8.dt.platform.services.core.runtimeType.EnterprisePlatform";
    private static final String ID_RE = "[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}";
    private static final String VERSION_RE = "8\\.\\d+\\.\\d+\\.\\d+";
    private final String instance = UUID.randomUUID().toString();
    private Path dir;
    private ScheduledExecutorService executor;
    private long heartbeat;
    private final Map<Class<?>, ServiceTracker<?, ?>> tracked = new HashMap<>();
    private <T> void track(BundleContext context, Class<T> type) { ServiceTracker<T,T> tracker=new ServiceTracker<>(context,type,null); tracker.open(); tracked.put(type,tracker); }

    @Override public void start(BundleContext context) throws Exception {
        dir = Platform.getStateLocation(context.getBundle()).toFile().toPath();
        Files.createDirectories(dir);
        track(context,IInfobaseManager.class);
        track(context,IInfobaseAssociationManager.class);
        track(context,IInfobaseAssociationContextProvider.class);
        executor = Executors.newSingleThreadScheduledExecutor(r -> {
            Thread t = new Thread(r, "Xandio-EDT-Access");
            t.setDaemon(true);
            return t;
        });
        executor.scheduleWithFixedDelay(this::tick, 0, 1000, TimeUnit.MILLISECONDS);
    }

    @Override public void stop(BundleContext context) throws Exception {
        if (executor != null) executor.shutdownNow();
        for (var tracker:tracked.values()) tracker.close();
        if (dir != null) Files.deleteIfExists(dir.resolve("ready.properties"));
    }

    private static String enc(String s) {
        return Base64.getUrlEncoder().withoutPadding().encodeToString(s.getBytes(StandardCharsets.UTF_8));
    }
    private static String dec(Properties p, String k) {
        return new String(Base64.getUrlDecoder().decode(Objects.requireNonNull(p.getProperty(k))), StandardCharsets.UTF_8);
    }
    private static void write(Path path, String data) throws IOException {
        Path tmp = path.resolveSibling(path.getFileName() + "." + UUID.randomUUID() + ".tmp");
        try {
            Files.writeString(tmp, data, StandardCharsets.US_ASCII, StandardOpenOption.CREATE_NEW);
            Files.move(tmp, path, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
        } finally { Files.deleteIfExists(tmp); }
    }

    private void tick() {
        try {
            long now = System.currentTimeMillis();
            if (now - heartbeat >= 10000) {
                String ws = ResourcesPlugin.getWorkspace().getRoot().getLocation().toOSString();
                write(dir.resolve("ready.properties"), "protocol=1\ninstance=" + instance + "\ntime=" + now + "\nworkspace=" + enc(ws) + "\n");
                heartbeat = now;
            }
            try (DirectoryStream<Path> entries = Files.newDirectoryStream(dir, "req-*.properties")) {
                for (Path req : entries) {
                    if (Thread.currentThread().isInterrupted()) return;
                    String name = req.getFileName().toString();
                    String id = name.substring(4, name.length() - 11);
                    if (id.matches(ID_RE)) process(req, id);
                }
            }
        } catch (Exception e) {
            // A transient startup or IO failure is reflected by an expired heartbeat.
        }
    }

    private void process(Path req, String id) throws IOException {
        if (!Files.isRegularFile(req, LinkOption.NOFOLLOW_LINKS) || Files.size(req) > 8192) return;
        Path running = dir.resolve("run-" + id + ".properties");
        try { Files.move(req, running, StandardCopyOption.ATOMIC_MOVE); }
        catch (NoSuchFileException | FileAlreadyExistsException e) { return; }
        String response;
        try {
            Properties p = new Properties();
            try (InputStream in = Files.newInputStream(running)) { p.load(in); }
            if (!instance.equals(p.getProperty("instance")) || !id.equals(p.getProperty("id")))
                throw new IllegalArgumentException("Request does not belong to this EDT instance.");
            long deadline = Long.parseLong(p.getProperty("expires"));
            long now = System.currentTimeMillis();
            if (deadline < now || deadline > now + 120000) throw new IllegalArgumentException("Request expired.");
            response = execute(p, deadline);
        } catch (Exception e) {
            Throwable cause = e instanceof java.lang.reflect.InvocationTargetException && e.getCause()!=null ? e.getCause() : e;
            String message = cause.getClass().getSimpleName() + ": " + Objects.toString(cause.getMessage(), "EDT access error");
            response = "ok=false\nerror=" + enc(message.substring(0, Math.min(message.length(), 1000))) + "\n";
        } finally { Files.deleteIfExists(running); }
        write(dir.resolve("res-" + id + ".properties"), "id=" + id + "\ninstance=" + instance + "\n" + response);
    }

    private <T> T service(Class<T> type) throws Exception {
        var tracker=tracked.get(type);
        if(tracker!=null){Object current=tracker.getService();if(current==null)throw new IllegalStateException("EDT service is not ready: "+type.getSimpleName());return type.cast(current);}
        Bundle bundle = Platform.getBundle("com._1c.g5.v8.dt.platform.services.core");
        if (bundle == null) throw new IllegalStateException("EDT platform services unavailable.");
        Class<?> cls = bundle.loadClass("com._1c.g5.v8.dt.internal.platform.services.core.PlatformServicesCore");
        Method getDefault = cls.getDeclaredMethod("getDefault");
        getDefault.setAccessible(true);
        Object core = getDefault.invoke(null);
        if (core == null) throw new IllegalStateException("EDT platform services are starting.");
        Method getInjector = cls.getDeclaredMethod("getInjector");
        getInjector.setAccessible(true);
        return ((Injector)getInjector.invoke(core)).getInstance(type);
    }

    private InfobaseReference target(IInfobaseManager manager, IProject project, UUID uuid, String destination, String name) throws Exception {
        InfobaseReference ref = manager.findInfobaseByUuid(uuid).orElseThrow(() -> new IllegalStateException("Infobase UUID not found."));
        if (!name.equals(ref.getName()) || !(ref.getConnectionString() instanceof FileConnectionString file) ||
                !Files.isSameFile(Path.of(file.getFile()), Path.of(destination))) throw new IllegalStateException("Infobase name/path mismatch.");
        var contexts = service(IInfobaseAssociationContextProvider.class);
        var association = service(IInfobaseAssociationManager.class).getAssociation(project, contexts.get(project))
                .orElseThrow(() -> new IllegalStateException("No association in the current project context."));
        if (!association.getInfobases().stream().anyMatch(x -> uuid.equals(x.getUuid())))
            throw new IllegalStateException("Infobase does not belong to the selected project/context.");
        return ref;
    }

    private static Path backupLauncher() throws IOException {
        Path file = Path.of(System.getenv("APPDATA"), "1C", "1CEStart", "ibases.v8i");
        if (!Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS)) throw new IOException("Launcher list not found.");
        Path backup = file.resolveSibling("ibases.v8i.xandio-platform-" + UUID.randomUUID() + ".bak");
        Files.copy(file, backup);
        if (Files.mismatch(file, backup) != -1) throw new IOException("Launcher backup verification failed.");
        return backup;
    }

    private String execute(Properties p, long deadline) throws Exception {
        String projectName = dec(p, "project"), destination = dec(p, "destination"), name = dec(p, "name");
        UUID uuid = UUID.fromString(p.getProperty("registrationId"));
        String op = p.getProperty("operation");
        if (!"set".equals(op) && !"read".equals(op)) throw new IllegalArgumentException("Unknown operation.");
        IProject project = ResourcesPlugin.getWorkspace().getRoot().getProject(projectName);
        if (!project.isAccessible()) throw new IllegalStateException("EDT project is not open.");
        IInfobaseManager manager = service(IInfobaseManager.class);
        InfobaseReference ref = target(manager, project, uuid, destination, name);
        IInfobaseAccessManager access = service(IInfobaseAccessManager.class);
        String version = p.getProperty("version", "");
        String backup = "";
        if ("set".equals(op)) {
            if (!version.matches(VERSION_RE)) throw new IllegalArgumentException("Exact platform version required.");
            var runtimes = service(IResolvableRuntimeInstallationManager.class);
            var candidates = runtimes.findUsefulForProjectAndInfobase(TYPE, project, ref, InfobaseAccessType.UPDATE).stream()
                    .filter(x -> x instanceof FixedRuntimeResolvable && version.equals(x.getVersionMask()))
                    .map(x -> (FixedRuntimeResolvable)x).toList();
            var x64 = candidates.stream().filter(x -> x.getResolvedInstallation().getArch() == Arch.X86_64).toList();
            if (!x64.isEmpty()) candidates = x64;
            if (candidates.size() != 1) throw new IllegalStateException("No unique compatible installed EDT runtime for " + version + ".");
            FixedRuntimeResolvable selected = candidates.get(0);
            if (System.currentTimeMillis() > deadline) throw new IllegalStateException("Request expired before write.");
            // Native EDT preference, exactly the value displayed in InfobaseAccessSettingsDialog.
            access.updateSelectedInstallation(project, ref, selected);
            // Do not move the launcher group. Only the version is changed through EDT's own model.
            if (!version.equals(ref.getVersion())) {
                backup = backupLauncher().toString();
                InfobaseReference copy = EcoreUtil.copy(ref);
                copy.setVersion(version);
                manager.update(copy);
            }
            ref = target(manager, project, uuid, destination, name);
            var actual = access.loadSelectedInstallation(project, ref).orElseThrow(() -> new IllegalStateException("Selected installation was not stored."));
            if (!(actual instanceof FixedRuntimeResolvable) || !version.equals(actual.getVersionMask()) || !selected.equals(actual))
                throw new IllegalStateException("EDT selected installation read-back did not match.");
            if (!version.equals(ref.getVersion())) throw new IllegalStateException("Launcher version read-back did not match.");
        }
        var actual = access.loadSelectedInstallation(project, ref).orElse(null);
        String selectedVersion = actual instanceof FixedRuntimeResolvable ? actual.getVersionMask() : "";
        return "ok=true\nregistrationId=" + uuid + "\nplatform=" + selectedVersion + "\nlauncherVersion=" +
                Objects.toString(ref.getVersion(), "") + "\nbackup=" + enc(backup) + "\n";
    }
}
