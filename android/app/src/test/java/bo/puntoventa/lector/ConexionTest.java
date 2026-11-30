package bo.puntoventa.lector;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class ConexionTest {
    private static final String K = "0123456789abcdef0123456789abcdef";

    @Test
    public void aceptaLaDireccionDelQr() {
        Conexion c = Conexion.desdeUrl("https://192.168.1.20:8766/movil.html?k=" + K);
        assertNotNull(c);
        assertEquals("192.168.1.20", c.ip);
        assertEquals(K, c.codigo);
        assertEquals("https://192.168.1.20:8766/movil.html?k=" + K, c.url());
        assertEquals("https://192.168.1.20:8766", c.origen());
        assertEquals("192.168.1.20:8766", c.hostPuerto());
    }

    @Test
    public void aceptaLasTresRedesPrivadas() {
        assertNotNull(Conexion.desdeUrl("https://10.0.0.5:8766/movil.html?k=" + K));
        assertNotNull(Conexion.desdeUrl("https://172.16.0.5:8766/movil.html?k=" + K));
        assertNotNull(Conexion.desdeUrl("https://172.31.255.254:8766/movil.html?k=" + K));
        assertNotNull(Conexion.desdeUrl("  HTTPS://192.168.0.2:8766/movil.html?k=" + K + "  "));
    }

    @Test
    public void ignoraOtrosParametros() {
        Conexion c = Conexion.desdeUrl("https://192.168.1.20:8766/movil.html?x=1&k=" + K);
        assertNotNull(c);
        assertEquals("https://192.168.1.20:8766/movil.html?k=" + K, c.url());
    }

    @Test
    public void rechazaDireccionesNoValidas() {
        String[] malas = {
                null, "", "hola",
                "http://192.168.1.20:8766/movil.html?k=" + K,          // sin cifrar
                "https://192.168.1.20/movil.html?k=" + K,               // sin puerto
                "https://192.168.1.20:8765/movil.html?k=" + K,          // otro puerto
                "https://192.168.1.20:8766/index.html?k=" + K,          // otra página
                "https://192.168.1.20:8766/movil.html",                 // sin código
                "https://192.168.1.20:8766/movil.html?k=",              // código vacío
                "https://192.168.1.20:8766/movil.html?k=abc",           // código corto
                "https://192.168.1.20:8766/movil.html?k=" + K + "&k=" + K, // dos códigos
                "https://192.168.1.20:8766/movil.html?k=ab%3Ccd%3Eefgh", // caracteres raros
                "https://192.168.1.20:8766/movil.html?k=" + K + "#x",   // fragmento
                "https://8.8.8.8:8766/movil.html?k=" + K,               // IP pública
                "https://172.32.0.1:8766/movil.html?k=" + K,            // fuera de 172.16/12
                "https://172.15.0.1:8766/movil.html?k=" + K,
                "https://192.169.1.1:8766/movil.html?k=" + K,
                "https://127.0.0.1:8766/movil.html?k=" + K,             // el propio teléfono
                "https://169.254.1.1:8766/movil.html?k=" + K,
                "https://192.168.1.256:8766/movil.html?k=" + K,
                "https://192.168.01.20:8766/movil.html?k=" + K,         // octal
                "https://ejemplo.com:8766/movil.html?k=" + K,           // nombre
                "https://192.168.1.20.ejemplo.com:8766/movil.html?k=" + K,
                "https://usuario@192.168.1.20:8766/movil.html?k=" + K,
                "https://[::1]:8766/movil.html?k=" + K,
                "https://192.168.1.20:8766/movil.html/../x?k=" + K,
                "javascript:alert(1)",
        };
        for (String m : malas) assertNull("debería rechazar: " + m, Conexion.desdeUrl(m));
    }

    @Test
    public void conexionEscritaAMano() {
        Conexion c = Conexion.desdeManual(" 192.168.1.20 ", " 0123 4567-89AB CDEF 0123456789abcdef ");
        assertNotNull(c);
        assertEquals("https://192.168.1.20:8766/movil.html?k=" + K, c.url());
        assertNotNull(Conexion.desdeManual("192.168.1.20:8766", K));
        // Dirección completa pegada en el campo de la IP
        assertNotNull(Conexion.desdeManual("https://10.1.2.3:8766/movil.html?k=" + K, ""));
        assertNotNull(Conexion.desdeManual("https://10.1.2.3:8766", K));
        assertNull(Conexion.desdeManual("https://10.1.2.3:9999", K));
        assertNull(Conexion.desdeManual("8.8.8.8", K));
        assertNull(Conexion.desdeManual("192.168.1.20", ""));
        assertNull(Conexion.desdeManual("192.168.1.20", "corto"));
        assertNull(Conexion.desdeManual(null, K));
    }

    @Test
    public void reconoceElOrigenDeLaComputadora() {
        Conexion c = Conexion.desdeUrl("https://192.168.1.20:8766/movil.html?k=" + K);
        assertNotNull(c);
        assertTrue(c.esDeEstaComputadora("https://192.168.1.20:8766/movil.html?k=otro"));
        assertTrue(c.esDeEstaComputadora("https://192.168.1.20:8766/js/movil.js"));
        assertFalse(c.esDeEstaComputadora("https://192.168.1.21:8766/movil.html"));
        assertFalse(c.esDeEstaComputadora("http://192.168.1.20:8766/movil.html"));
        assertFalse(c.esDeEstaComputadora("https://192.168.1.20:8765/"));
        assertFalse(c.esDeEstaComputadora("https://192.168.1.20.evil.com:8766/"));
        assertFalse(c.esDeEstaComputadora(null));
    }

    @Test
    public void ipPrivada() {
        assertTrue(Conexion.esIpPrivada("10.255.255.254"));
        assertTrue(Conexion.esIpPrivada("192.168.100.1"));
        assertFalse(Conexion.esIpPrivada("11.0.0.1"));
        assertFalse(Conexion.esIpPrivada("1.2.3"));
        assertFalse(Conexion.esIpPrivada("192.168.1.x"));
    }

    @Test
    public void huellaSha256() {
        // SHA-256 de "abc"
        assertEquals("BA:78:16:BF:8F:01:CF:EA:41:41:40:DE:5D:AE:22:23:B0:03:61:A3:96:17:7A:9C:B4:10:FF:61:F2:00:15:AD",
                Huella.sha256("abc".getBytes(java.nio.charset.StandardCharsets.US_ASCII)));
        assertNull(Huella.sha256(new byte[0]));
        assertTrue(Huella.iguales("AA:BB", "AA:BB"));
        assertFalse(Huella.iguales("AA:BB", "AA:BC"));
        assertFalse(Huella.iguales(null, "AA"));
    }
}
