package com.armando.traductoroffline

import android.app.Activity
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.Base64
import android.util.Log
import android.content.Intent
import android.net.Uri
import android.provider.DocumentsContract
import androidx.activity.result.ActivityResult
import app.tauri.annotation.ActivityCallback
import java.io.File
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.nl.languageid.LanguageIdentification
import com.google.mlkit.nl.languageid.LanguageIdentificationOptions
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.TextRecognizer
import com.google.mlkit.vision.text.chinese.ChineseTextRecognizerOptions
import com.google.mlkit.vision.text.japanese.JapaneseTextRecognizerOptions
import com.google.mlkit.vision.text.latin.TextRecognizerOptions

@InvokeArg
class LeerArgs {
    var imagen: String = ""
    var idioma: String = "auto"
}

// OCR sin internet con ML Kit (modelos incluidos en el APK): latino, japones y chino.
@InvokeArg
class DetectarArgs {
    var texto: String = ""
}

@InvokeArg
class ElegirArgs {
    var idioma: String = "auto"
}

@TauriPlugin
class OcrPlugin(private val activity: Activity) : Plugin(activity) {
    private val latino: TextRecognizer by lazy { TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS) }
    private val japones: TextRecognizer by lazy { TextRecognition.getClient(JapaneseTextRecognizerOptions.Builder().build()) }
    private val chino: TextRecognizer by lazy { TextRecognition.getClient(ChineseTextRecognizerOptions.Builder().build()) }

    private fun leerCon(r: TextRecognizer, img: InputImage): String = Tasks.await(r.process(img)).text.trim()
    private fun tieneKana(s: String) = s.any { it in '\u3040'..'\u30FF' }
    private fun cuentaCjk(s: String) = s.count { it in '\u3040'..'\u30FF' || it in '\u4E00'..'\u9FFF' }

    // Galeria desde el plugin: el selector del WebView pierde el resultado cuando Android
    // recrea la pantalla (la app ocupa mucha memoria). Este mecanismo si sobrevive.
    private var idiomaPendiente = "auto"

    @Command
    fun elegirImagen(invoke: Invoke) {
        Log.i("OcrPlugin", "elegirImagen: abriendo galeria")
        idiomaPendiente = invoke.parseArgs(ElegirArgs::class.java).idioma
        val intent = Intent(Intent.ACTION_GET_CONTENT)
        intent.type = "image/*"
        intent.addCategory(Intent.CATEGORY_OPENABLE)
        startActivityForResult(invoke, intent, "alElegirImagen")
    }

    @ActivityCallback
    fun alElegirImagen(invoke: Invoke, result: ActivityResult) {
        Log.i("OcrPlugin", "alElegirImagen code=" + result.resultCode + " data=" + result.data + " uri=" + result.data?.data + " clip=" + result.data?.clipData)
        val uri = result.data?.data
        if (result.resultCode != Activity.RESULT_OK || uri == null) {
            invoke.reject("CANCELADO")
            return
        }
        Thread {
            try {
                val bytes = activity.contentResolver.openInputStream(uri)?.use { it.readBytes() }
                    ?: throw Exception("No se pudo abrir la imagen")
                invoke.resolve(ocrDeBytes(bytes, idiomaPendiente))
            } catch (e: Exception) {
                Log.e("OcrPlugin", "Fallo de OCR", e); invoke.reject(e.toString() + " @ " + e.stackTrace.take(4).joinToString(" | "))
            }
        }.start()
    }

    private fun ocrDeBytes(bytes: ByteArray, idioma: String): JSObject {
        val inicio = System.currentTimeMillis()
        var bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.size) ?: throw Exception("No se pudo abrir la imagen")
        val lado = maxOf(bmp.width, bmp.height)
        if (lado > 2400) {
            val f = 2400f / lado
            bmp = Bitmap.createScaledBitmap(bmp, (bmp.width * f).toInt(), (bmp.height * f).toInt(), true)
        }
        val img = InputImage.fromBitmap(bmp, 0)
        var modelo = "latino"
        var texto: String
        when (idioma) {
            "ja" -> { modelo = "ja"; texto = leerCon(japones, img) }
            "zh" -> { modelo = "zh"; texto = leerCon(chino, img) }
            "auto" -> {
                texto = leerCon(latino, img)
                val ja = leerCon(japones, img)
                if (tieneKana(ja)) { modelo = "ja"; texto = ja }
                else if (cuentaCjk(ja) >= 2) { modelo = "zh"; texto = leerCon(chino, img) }
            }
            else -> texto = leerCon(latino, img)
        }
        val r = JSObject()
        r.put("texto", texto)
        r.put("modelo", modelo)
        r.put("ms", System.currentTimeMillis() - inicio)
        return r
    }
    // Importar modelos: el usuario elige una carpeta (por ejemplo Descargas/models-android)
    // y se copia todo su contenido a la memoria interna de la app (files/models).
    @Command
    fun importarModelos(invoke: Invoke) {
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE)
        startActivityForResult(invoke, intent, "alElegirCarpeta")
    }

    @ActivityCallback
    fun alElegirCarpeta(invoke: Invoke, result: ActivityResult) {
        val arbol = result.data?.data
        if (result.resultCode != Activity.RESULT_OK || arbol == null) {
            invoke.reject("No se eligio ninguna carpeta")
            return
        }
        Thread {
            try {
                val destino = File(activity.filesDir, "models")
                destino.mkdirs()
                val cuenta = longArrayOf(0, 0)
                copiarArbol(arbol, DocumentsContract.getTreeDocumentId(arbol), destino, cuenta)
                if (!File(destino, "translategemma-4b-it.Q4_K_M.gguf").isFile) {
                    invoke.reject("En esa carpeta no esta translategemma-4b-it.Q4_K_M.gguf")
                    return@Thread
                }
                val r = JSObject()
                r.put("archivos", cuenta[0])
                r.put("mb", cuenta[1] / 1048576.0)
                invoke.resolve(r)
            } catch (e: Exception) {
                invoke.reject(e.message ?: "Error al copiar los modelos")
            }
        }.start()
    }

    private fun copiarArbol(arbol: Uri, docId: String, destino: File, cuenta: LongArray) {
        val hijos = DocumentsContract.buildChildDocumentsUriUsingTree(arbol, docId)
        val columnas = arrayOf(
            DocumentsContract.Document.COLUMN_DOCUMENT_ID,
            DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_MIME_TYPE
        )
        activity.contentResolver.query(hijos, columnas, null, null, null)?.use { c ->
            while (c.moveToNext()) {
                val id = c.getString(0)
                val nombre = c.getString(1)
                if (c.getString(2) == DocumentsContract.Document.MIME_TYPE_DIR) {
                    val sub = File(destino, nombre)
                    sub.mkdirs()
                    copiarArbol(arbol, id, sub, cuenta)
                } else {
                    val origen = DocumentsContract.buildDocumentUriUsingTree(arbol, id)
                    activity.contentResolver.openInputStream(origen)?.use { entrada ->
                        File(destino, nombre).outputStream().use { salida ->
                            cuenta[1] += entrada.copyTo(salida, 1 shl 20)
                        }
                    }
                    cuenta[0]++
                }
            }
        }
    }
    // Deteccion de idioma sin internet (ML Kit Language ID): el mas probable entre los 8 de la app.
    private val idiomas = setOf("es", "en", "de", "fr", "it", "ja", "zh", "pt")
    private val identificador by lazy {
        LanguageIdentification.getClient(
            LanguageIdentificationOptions.Builder().setConfidenceThreshold(0.01f).build()
        )
    }

    @Command
    fun detectar(invoke: Invoke) {
        val args = invoke.parseArgs(DetectarArgs::class.java)
        Thread {
            try {
                val posibles = Tasks.await(identificador.identifyPossibleLanguages(args.texto))
                var mejor = ""
                var confianza = 0f
                for (p in posibles) {
                    val codigo = p.languageTag.substringBefore("-")
                    if (codigo in idiomas && p.confidence > confianza) {
                        mejor = codigo
                        confianza = p.confidence
                    }
                }
                val r = JSObject()
                r.put("idioma", mejor)
                r.put("confianza", confianza.toDouble())
                invoke.resolve(r)
            } catch (e: Exception) {
                invoke.reject(e.message ?: "Error al detectar el idioma")
            }
        }.start()
    }
    @Command
    fun leer(invoke: Invoke) {
        val args = invoke.parseArgs(LeerArgs::class.java)
        Thread {
            try {
                val inicio = System.currentTimeMillis()
                val bytes = Base64.decode(args.imagen, Base64.DEFAULT)
                var bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.size) ?: throw Exception("No se pudo abrir la imagen")
                val lado = maxOf(bmp.width, bmp.height)
                if (lado > 2400) {
                    val f = 2400f / lado
                    bmp = Bitmap.createScaledBitmap(bmp, (bmp.width * f).toInt(), (bmp.height * f).toInt(), true)
                }
                val img = InputImage.fromBitmap(bmp, 0)
                var modelo = "latino"
                var texto: String
                when (args.idioma) {
                    "ja" -> { modelo = "ja"; texto = leerCon(japones, img) }
                    "zh" -> { modelo = "zh"; texto = leerCon(chino, img) }
                    "auto" -> {
                        texto = leerCon(latino, img)
                        val ja = leerCon(japones, img)
                        if (tieneKana(ja)) { modelo = "ja"; texto = ja }
                        else if (cuentaCjk(ja) >= 2) { modelo = "zh"; texto = leerCon(chino, img) }
                    }
                    else -> texto = leerCon(latino, img)
                }
                val r = JSObject()
                r.put("texto", texto)
                r.put("modelo", modelo)
                r.put("ms", System.currentTimeMillis() - inicio)
                invoke.resolve(r)
            } catch (e: Exception) {
                Log.e("OcrPlugin", "Fallo de OCR", e); invoke.reject(e.toString() + " @ " + e.stackTrace.take(4).joinToString(" | "))
            }
        }.start()
    }
}