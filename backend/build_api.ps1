# Compila la API en dist\api\api.exe (PyInstaller, modo carpeta)
Set-Location $PSScriptRoot
$paquetes = "faster_whisper","ctranslate2","tokenizers","kokoro_onnx","espeakng_loader","piper","misaki",
            "unidic_lite","fugashi","jaconv","mojimoji","jieba","pypinyin","cn2an","lingua","phonemizer",
            "segments","csvw","language_tags","onnxruntime","av","soundfile","pytesseract"
$argumentos = @("$PSScriptRoot\run_api.py", "--name", "api", "--onedir", "--noconfirm", "--clean", "--console",
                "--distpath", "$PSScriptRoot\dist", "--workpath", "$PSScriptRoot\build", "--specpath", "$PSScriptRoot\build",
                "--paths", "$PSScriptRoot", "--collect-submodules", "uvicorn",
                "--hidden-import", "python_multipart", "--hidden-import", "multipart",
                "--collect-binaries", "nvidia.cudnn")
foreach ($p in $paquetes) { $argumentos += @("--collect-all", $p) }
& "$PSScriptRoot\.venv\Scripts\pyinstaller.exe" @argumentos
