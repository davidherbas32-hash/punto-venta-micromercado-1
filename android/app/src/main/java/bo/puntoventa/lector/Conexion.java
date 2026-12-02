package bo.puntoventa.lector;

import java.net.URI;
import java.net.URISyntaxException;
import java.util.Locale;

/**
 * Dirección de la página del teléfono en la computadora del punto de venta:
 * {@code https://<IPv4 privada>:8766/movil.html?k=<código>}.
 *
 * <p>Solo se aceptan direcciones de la red local (10/8, 172.16/12, 192.168/16), el puerto
 * 8766 y la ruta /movil.html, para que la app no pueda abrir ninguna otra página.
 * Clase de Java puro (sin Android) para poder probarla con JUnit.</p>
 */
public final class Conexion {
    public static final int PUERTO = 8766;
    public static final String RUTA = "/movil.html";

    /** IPv4 privada, por ejemplo "192.168.1.20". */
    public final String ip;
    /** Código de conexión (parámetro k). */
    public final String codigo;

    private Conexion(String ip, String codigo) {
        this.ip = ip;
        this.codigo = codigo;
    }

    /** Dirección completa y normalizada de la página del teléfono. */
    public String url() {
        return "https://" + ip + ":" + PUERTO + RUTA + "?k=" + codigo;
    }

    /** Origen web de la computadora: https://IP:8766 */
    /** La misma computadora (mismo código) en otra dirección IP del WiFi; null si la IP no es privada. */
    public Conexion conIp(String nuevaIp) {
        if (!esIpPrivada(nuevaIp)) return null;
        return crear(nuevaIp, codigo);
    }

    public String origen() {
        return "https://" + ip + ":" + PUERTO;
    }

    /** "IP:8766", clave para recordar el certificado de esa computadora. */
    public String hostPuerto() {
        return ip + ":" + PUERTO;
    }

    /**
     * Valida la dirección leída del código QR. Devuelve null si no es la de un punto de venta
     * de la red local.
     */
    public static Conexion desdeUrl(String texto) {
        if (texto == null) return null;
        texto = texto.trim();
        if (texto.isEmpty() || texto.length() > 300) return null;
        URI u;
        try {
            u = new URI(texto);
        } catch (URISyntaxException e) {
            return null;
        }
        if (!"https".equalsIgnoreCase(u.getScheme())) return null;
        if (u.getRawUserInfo() != null || u.getRawFragment() != null) return null;
        String ip = u.getHost();
        if (!esIpPrivada(ip)) return null;
        if (u.getPort() != PUERTO) return null;
        if (!RUTA.equals(u.getRawPath())) return null;
        String codigo = parametroK(u.getRawQuery());
        if (codigo == null) return null;
        return crear(ip, codigo);
    }

    /**
     * Conexión escrita a mano: IP de la computadora y código. Si en el campo de la IP se pegó
     * la dirección completa, se usa esa.
     */
    public static Conexion desdeManual(String ip, String codigo) {
        if (ip == null) return null;
        ip = ip.trim();
        if (ip.toLowerCase(Locale.ROOT).startsWith("https://")) {
            Conexion c = desdeUrl(ip);
            if (c != null) return c;
            // "https://IP:8766" sin código: se toma la IP y el código del otro campo.
            try {
                URI u = new URI(ip);
                if (u.getPort() != -1 && u.getPort() != PUERTO) return null;
                ip = u.getHost();
            } catch (URISyntaxException e) {
                return null;
            }
        } else if (ip.endsWith(":" + PUERTO)) {
            ip = ip.substring(0, ip.length() - (":" + PUERTO).length());
        }
        if (!esIpPrivada(ip)) return null;
        return crear(ip, normalizarCodigo(codigo));
    }

    /** Reconstruye una conexión guardada; null si ya no es válida. */
    public static Conexion guardada(String url) {
        return desdeUrl(url);
    }

    /** ¿La dirección pertenece a esta computadora (mismo esquema, IP y puerto)? */
    public boolean esDeEstaComputadora(String url) {
        if (url == null) return false;
        try {
            URI u = new URI(url);
            return "https".equalsIgnoreCase(u.getScheme()) && ip.equals(u.getHost()) && u.getPort() == PUERTO;
        } catch (URISyntaxException e) {
            return false;
        }
    }

    private static Conexion crear(String ip, String codigo) {
        if (!codigoValido(codigo)) return null;
        return new Conexion(normalizarIp(ip), codigo);
    }

    /** Quita espacios y guiones que se cuelan al copiar el código; el hexadecimal va en minúsculas. */
    static String normalizarCodigo(String codigo) {
        if (codigo == null) return null;
        String c = codigo.replaceAll("[\\s-]", "");
        if (c.matches("[0-9A-Fa-f]+")) c = c.toLowerCase(Locale.ROOT);
        return c;
    }

    static boolean codigoValido(String codigo) {
        return codigo != null && codigo.matches("[A-Za-z0-9_]{8,128}");
    }

    private static String parametroK(String consulta) {
        if (consulta == null) return null;
        String k = null;
        for (String par : consulta.split("&")) {
            if (par.startsWith("k=")) {
                if (k != null) return null; // dos códigos: dirección sospechosa
                k = par.substring(2);
            }
        }
        return k;
    }

    private static int[] octetos(String ip) {
        if (ip == null || !ip.matches("\\d{1,3}(\\.\\d{1,3}){3}")) return null;
        String[] p = ip.split("\\.");
        int[] o = new int[4];
        for (int i = 0; i < 4; i++) {
            if (p[i].length() > 1 && p[i].startsWith("0")) return null; // sin ceros a la izquierda (octal)
            o[i] = Integer.parseInt(p[i]);
            if (o[i] > 255) return null;
        }
        return o;
    }

    private static String normalizarIp(String ip) {
        int[] o = octetos(ip);
        return o[0] + "." + o[1] + "." + o[2] + "." + o[3];
    }

    /** IPv4 de red privada: 10.0.0.0/8, 172.16.0.0/12 o 192.168.0.0/16. */
    public static boolean esIpPrivada(String ip) {
        int[] o = octetos(ip);
        if (o == null) return false;
        return o[0] == 10
                || (o[0] == 172 && o[1] >= 16 && o[1] <= 31)
                || (o[0] == 192 && o[1] == 168);
    }
}
