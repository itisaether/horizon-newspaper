package io.github.itisaether.horizon.core;

import org.w3c.dom.Document;
import org.w3c.dom.Element;
import org.w3c.dom.NodeList;
import org.xml.sax.InputSource;
import javax.xml.parsers.DocumentBuilderFactory;
import java.io.*;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;
import java.util.zip.*;

/** Local structural/CRC validation, not a publisher signature or a replacement for EPUBCheck. */
public final class EpubVerifier {
    public static final long MAX_FILE = 20L * 1024 * 1024;
    private static final long MAX_EXPANDED = 80L * 1024 * 1024;
    public static String digest(InputStream in) throws IOException {
        try (InputStream input = in) {
            MessageDigest md = MessageDigest.getInstance("SHA-256"); byte[] buf = new byte[16384]; long total = 0; int n;
            while ((n = input.read(buf)) != -1) { total += n; if (total > MAX_FILE) throw new IOException("Файл слишком большой"); md.update(buf, 0, n); }
            StringBuilder result = new StringBuilder(); for (byte b : md.digest()) result.append(String.format(Locale.ROOT, "%02x", b & 255));
            return result.toString();
        } catch (java.security.NoSuchAlgorithmException e) { throw new IOException(e); }
    }
    public static String verify(File file) throws IOException {
        if (file.length() < 100 || file.length() > MAX_FILE) throw new IOException("Неверный размер EPUB");
        try (ZipInputStream stream = new ZipInputStream(new FileInputStream(file))) {
            ZipEntry first = stream.getNextEntry();
            if (first == null || !"mimetype".equals(first.getName()) || first.getMethod() != ZipEntry.STORED)
                throw new IOException("Это не EPUB: отсутствует mimetype");
        }
        try (ZipFile zip = new ZipFile(file)) {
            Set<String> names = new HashSet<>(); Enumeration<? extends ZipEntry> entries = zip.entries(); long expanded = 0;
            byte[] buf = new byte[16384]; int count = 0;
            while (entries.hasMoreElements()) {
                ZipEntry entry = entries.nextElement();
                if (++count > 2048 || !validPath(entry.getName()) || !names.add(entry.getName())) throw new IOException("Некорректный ZIP-каталог");
                CRC32 crc = new CRC32(); long length = 0;
                try (InputStream input = zip.getInputStream(entry)) {
                    int n; while ((n = input.read(buf)) != -1) {
                        length += n; expanded += n;
                        if (expanded > MAX_EXPANDED) throw new IOException("Слишком большой распакованный EPUB");
                        crc.update(buf, 0, n);
                    }
                }
                if (length != entry.getSize() || crc.getValue() != entry.getCrc()) throw new IOException("Ошибка целостности EPUB (CRC)");
            }
            if (!"application/epub+zip".equals(new String(read(zip, "mimetype", 64), StandardCharsets.US_ASCII))) throw new IOException("Неверный mimetype EPUB");
            Document container = xml(read(zip, "META-INF/container.xml", 512 * 1024));
            NodeList roots = container.getElementsByTagNameNS("urn:oasis:names:tc:opendocument:xmlns:container", "rootfile");
            if (roots.getLength() == 0) throw new IOException("Нет пакета EPUB");
            String opfPath = ((Element) roots.item(0)).getAttribute("full-path");
            if (!validPath(opfPath)) throw new IOException("Неверный путь пакета EPUB");
            Document opf = xml(read(zip, opfPath, 512 * 1024));
            if (!"package".equals(opf.getDocumentElement().getLocalName())) throw new IOException("Неверный пакет EPUB");
            Map<String, String> items = new HashMap<>();
            NodeList manifest = opf.getElementsByTagNameNS("http://www.idpf.org/2007/opf", "item");
            for (int i = 0; i < manifest.getLength(); i++) {
                Element item = (Element) manifest.item(i); String id = item.getAttribute("id");
                URI href = URI.create(opfPath).resolve(item.getAttribute("href")).normalize();
                if (href.isAbsolute() || href.getAuthority() != null || !validPath(href.getPath()) || !names.contains(href.getPath())
                        || id.isEmpty() || items.put(id, item.getAttribute("media-type")) != null) throw new IOException("Отсутствует ресурс EPUB");
            }
            NodeList spine = opf.getElementsByTagNameNS("http://www.idpf.org/2007/opf", "itemref");
            if (spine.getLength() == 0) throw new IOException("Нет страниц EPUB");
            for (int i = 0; i < spine.getLength(); i++) {
                String type = items.get(((Element) spine.item(i)).getAttribute("idref"));
                if (!"application/xhtml+xml".equals(type)) throw new IOException("Повреждено оглавление EPUB");
            }
        } catch (RuntimeException e) { throw new IOException("Повреждён EPUB", e); }
        return digest(new FileInputStream(file));
    }
    private static boolean validPath(String path) {
        return path != null && !path.isEmpty() && !path.startsWith("/") && !path.contains("\\")
                && !path.contains("\u0000") && !Arrays.asList(path.split("/")).contains("..");
    }
    private static byte[] read(ZipFile zip, String path, int max) throws IOException {
        ZipEntry entry = zip.getEntry(path); if (entry == null || entry.getSize() > max) throw new IOException("Нет ресурса: " + path);
        try (InputStream in = zip.getInputStream(entry); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] bytes = new byte[8192]; int n; while ((n = in.read(bytes)) != -1) { if (out.size() + n > max) throw new IOException("Ресурс слишком большой"); out.write(bytes, 0, n); } return out.toByteArray();
        }
    }
    private static Document xml(byte[] bytes) throws IOException {
        String text = new String(bytes, StandardCharsets.UTF_8);
        // These metadata files never require a DTD. Reject UTF-16/NUL and declarations before parsing.
        if (text.indexOf('\u0000') >= 0 || text.toUpperCase(Locale.ROOT).contains("<!DOCTYPE") || text.toUpperCase(Locale.ROOT).contains("<!ENTITY")) throw new IOException("Недопустимый XML EPUB");
        try {
            DocumentBuilderFactory factory = DocumentBuilderFactory.newInstance(); factory.setNamespaceAware(true); factory.setExpandEntityReferences(false);
            javax.xml.parsers.DocumentBuilder builder = factory.newDocumentBuilder();
            builder.setEntityResolver((publicId, systemId) -> new InputSource(new StringReader("")));
            return builder.parse(new ByteArrayInputStream(bytes));
        } catch (Exception e) { throw new IOException("Повреждён XML EPUB", e); }
    }
}
