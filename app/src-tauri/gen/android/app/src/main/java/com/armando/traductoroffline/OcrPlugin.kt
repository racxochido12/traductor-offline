package com.armando.traductoroffline

import android.app.Activity
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.Base64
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

@TauriPlugin
class OcrPlugin(private val activity: Activity) : Plugin(activity) {
    private val latino: TextRecognizer by lazy { TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS) }
    private val japones: TextRecognizer by lazy { TextRecognition.getClient(JapaneseTextRecognizerOptions.Builder().build()) }
    private val chino: TextRecognizer by lazy { TextRecognition.getClient(ChineseTextRecognizerOptions.Builder().build()) }

    private fun leerCon(r: TextRecognizer, img: InputImage): String = Tasks.await(r.process(img)).text.trim()
    private fun tieneKana(s: String) = s.any { it in '\u3040'..'\u30FF' }
    private fun cuentaCjk(s: String) = s.count { it in '\u3040'..'\u30FF' || it in '\u4E00'..'\u9FFF' }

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
                invoke.reject(e.message ?: "Error de OCR")
            }
        }.start()
    }
}