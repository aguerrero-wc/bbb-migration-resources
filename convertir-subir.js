// convertir-y-subir.js
const fs = require('fs');
const { exec } = require('child_process');
const path = require('path');
const { DigitalOceanUploader, uploadAndUpdateCSV } = require('./upload-manager');

class BBBConverterWithUpload {
    
    constructor(options = {}) {
        this.outputDir = options.outputDir || './videos_convertidos';
        this.dockerImage = 'fracpete/bbb-render:latest';
        this.uploader = new DigitalOceanUploader();
        
        // Configuraciones
        this.uploadAfterConvert = options.uploadAfterConvert !== false; // true por defecto
        this.keepLocalFiles = options.keepLocalFiles !== false; // true por defecto
        this.jsonFile = options.jsonFile || './mis-grabaciones.json';
        
        // Crear directorio de salida si no existe
        if (!fs.existsSync(this.outputDir)) {
            fs.mkdirSync(this.outputDir, { recursive: true });
        }

        console.log(`🔧 CONFIGURACIÓN:`);
        console.log(`   Directorio salida: ${this.outputDir}`);
        console.log(`   Subir a CDN: ${this.uploadAfterConvert ? 'Sí' : 'No'}`);
        console.log(`   Mantener archivos locales: ${this.keepLocalFiles ? 'Sí' : 'No'}`);
        console.log(`   Imagen Docker: ${this.dockerImage}`);
    }

    limpiarNombreArchivo(nombre) {
        return nombre
            .replace(/[<>:"/\\|?*]/g, '')
            .replace(/\s+/g, '_')
            .substring(0, 80)
            .trim();
    }

    async convertirGrabacion(url, nombreOriginal, recordId, index) {
        const nombreLimpio = this.limpiarNombreArchivo(nombreOriginal);
        const nombreArchivo = `${String(index + 1).padStart(3, '0')}_${nombreLimpio}`;
        const rutaArchivoMP4 = path.join(this.outputDir, `${nombreArchivo}.mp4`);
        
        console.log(`\n🎬 [${index + 1}] Procesando: ${nombreOriginal}`);
        console.log(`📁 Archivo: ${nombreArchivo}.mp4`);
        console.log(`🆔 Record ID: ${recordId}`);

        // Verificar si ya existe localmente
        if (fs.existsSync(rutaArchivoMP4)) {
            console.log(`⏭️ Archivo local ya existe, saltando conversión...`);
            
            if (this.uploadAfterConvert) {
                return await this.procesarUpload(rutaArchivoMP4, recordId, nombreOriginal);
            }
            
            return { success: true, skipped: true, file: rutaArchivoMP4 };
        }

        // Comando Docker para conversión
        const comando = `docker run --rm -u $(id -u):$(id -g) ` +
                       `--platform linux/amd64 ` +
                       `-v "${path.resolve(this.outputDir)}":/workspace ` +
                       `-t ${this.dockerImage} ` +
                       `bbbr_convert -u "${url}" -n "${nombreArchivo}"`;

        console.log(`🔄 Iniciando conversión...`);
        
        try {
            // Ejecutar conversión
            const conversionResult = await this.ejecutarComando(comando, nombreOriginal);
            
            if (!conversionResult.success) {
                return conversionResult;
            }

            // Verificar que se creó el archivo
            if (!fs.existsSync(rutaArchivoMP4)) {
                return {
                    success: false,
                    error: 'El archivo MP4 no se generó correctamente'
                };
            }

            const fileSize = fs.statSync(rutaArchivoMP4).size;
            const fileSizeMB = (fileSize / (1024 * 1024)).toFixed(2);
            
            console.log(`✅ Conversión completada: ${fileSizeMB} MB`);

            // Subir a CDN si está habilitado
            if (this.uploadAfterConvert) {
                const uploadResult = await this.procesarUpload(rutaArchivoMP4, recordId, nombreOriginal);
                
                // Eliminar archivo local si la subida fue exitosa y no se quieren mantener
                if (uploadResult.success && uploadResult.uploaded && !this.keepLocalFiles) {
                    try {
                        fs.unlinkSync(rutaArchivoMP4);
                        console.log(`🗑️ Archivo local eliminado (disponible en CDN)`);
                    } catch (error) {
                        console.log(`⚠️ No se pudo eliminar archivo local: ${error.message}`);
                    }
                }
                
                return uploadResult;
            }

            return {
                success: true,
                file: rutaArchivoMP4,
                size: fileSizeMB,
                converted: true
            };

        } catch (error) {
            console.log(`❌ Error en conversión: ${error.message}`);
            return {
                success: false,
                error: error.message
            };
        }
    }

    async ejecutarComando(comando, nombreGrabacion) {
        return new Promise((resolve) => {
            const proceso = exec(comando, { 
                maxBuffer: 1024 * 1024 * 50,
                timeout: 3600000 // 60 minutos timeout
            });

            proceso.stdout.on('data', (data) => {
                process.stdout.write(data);
            });

            proceso.stderr.on('data', (data) => {
                process.stderr.write(data);
            });

            proceso.on('close', (code) => {
                if (code === 0) {
                    resolve({ success: true });
                } else {
                    resolve({ 
                        success: false, 
                        error: `Docker exit code: ${code}` 
                    });
                }
            });

            proceso.on('error', (error) => {
                resolve({ 
                    success: false, 
                    error: error.message 
                });
            });
        });
    }

    async procesarUpload(archivoMP4, recordId, nombreOriginal) {
        console.log(`📤 Subiendo a Digital Ocean Spaces...`);
        
        try {
            const uploadResult = await this.uploader.uploadMP4(archivoMP4, recordId, nombreOriginal);
            
            if (uploadResult.success) {
                console.log(`✅ Subida exitosa: ${uploadResult.url}`);
                
                // Actualizar archivos JSON y CSV
                await this.actualizarArchivos();
                
                return {
                    success: true,
                    uploaded: true,
                    url: uploadResult.url,
                    size: uploadResult.size,
                    file: archivoMP4,
                    cached: uploadResult.cached
                };
            } else {
                console.log(`❌ Error en subida: ${uploadResult.error}`);
                return {
                    success: true, // La conversión fue exitosa
                    uploaded: false,
                    uploadError: uploadResult.error,
                    file: archivoMP4
                };
            }
        } catch (error) {
            console.log(`💥 Error procesando upload: ${error.message}`);
            return {
                success: true,
                uploaded: false,
                uploadError: error.message,
                file: archivoMP4
            };
        }
    }

    async actualizarArchivos() {
        try {
            const { CSVUpdater } = require('./upload-manager');
            const csvUpdater = new CSVUpdater();
            
            // Actualizar JSON con info de CDN
            const updatedJSON = csvUpdater.updateJSONWithCDN(this.jsonFile);
            
            // Generar CSV actualizado
            const updatedCSV = csvUpdater.generateCSVWithCDN(this.jsonFile);
            
            console.log(`📄 Archivos actualizados: JSON y CSV`);
            
        } catch (error) {
            console.log(`⚠️ Error actualizando archivos: ${error.message}`);
        }
    }

    async procesarTodas(opciones = {}) {
        const {
            soloPublicadas = true,
            saltarExistentes = true,
            maxProcesos = 1,
            filtroNombre = null,
            iniciarDesde = 0
        } = opciones;

        try {
            // Leer JSON
            const datos = JSON.parse(fs.readFileSync(this.jsonFile, 'utf8'));
            
            if (!datos.grabaciones) {
                throw new Error('El JSON no contiene grabaciones');
            }

            // Filtrar grabaciones
            let grabaciones = datos.grabaciones;
            
            if (soloPublicadas) {
                grabaciones = grabaciones.filter(g => g.publicado);
            }
            
            if (filtroNombre) {
                grabaciones = grabaciones.filter(g => 
                    g.nombre.toLowerCase().includes(filtroNombre.toLowerCase())
                );
            }

            grabaciones = grabaciones.filter(g => 
                g.enlaces && g.enlaces.length > 0 && g.enlaces[0].url
            );

            // Aplicar inicio desde índice específico
            if (iniciarDesde > 0) {
                grabaciones = grabaciones.slice(iniciarDesde);
                console.log(`⏭️ Iniciando desde el ítem #${iniciarDesde + 1}`);
            }

            console.log(`\n📊 RESUMEN DE PROCESAMIENTO`);
            console.log(`Total grabaciones: ${datos.grabaciones.length}`);
            console.log(`Grabaciones a procesar: ${grabaciones.length}`);
            console.log(`Subir a CDN: ${this.uploadAfterConvert ? 'Sí' : 'No'}`);

            const resultados = {
                exitosos: [],
                fallidos: [],
                saltados: []
            };

            // Procesar grabaciones
            for (let i = 0; i < grabaciones.length; i++) {
                const grabacion = grabaciones[i];
                const url = grabacion.enlaces[0].url;
                const indexOriginal = iniciarDesde + i;

                console.log(`\n🎯 Progreso: ${i + 1}/${grabaciones.length}`);
                
                try {
                    const resultado = await this.convertirGrabacion(
                        url, 
                        grabacion.nombre, 
                        grabacion.id, 
                        indexOriginal
                    );
                    
                    if (resultado.success) {
                        if (resultado.skipped) {
                            resultados.saltados.push({
                                nombre: grabacion.nombre,
                                motivo: 'Ya existe'
                            });
                        } else {
                            resultados.exitosos.push({
                                nombre: grabacion.nombre,
                                archivo: resultado.file,
                                uploaded: resultado.uploaded,
                                url: resultado.url,
                                size: resultado.size
                            });
                        }
                    } else {
                        resultados.fallidos.push({
                            nombre: grabacion.nombre,
                            error: resultado.error
                        });
                    }
                } catch (error) {
                    console.log(`💥 Error inesperado: ${error.message}`);
                    resultados.fallidos.push({
                        nombre: grabacion.nombre,
                        error: error.message
                    });
                }

                // Pausa entre procesamiento
                if (i < grabaciones.length - 1) {
                    console.log(`⏳ Pausa de 10 segundos...`);
                    await new Promise(resolve => setTimeout(resolve, 10000));
                }
            }

            this.mostrarResumenFinal(resultados);
            return resultados;

        } catch (error) {
            console.log(`❌ Error: ${error.message}`);
            throw error;
        }
    }

    mostrarResumenFinal(resultados) {
        console.log(`\n📊 RESUMEN FINAL`);
        console.log(`=`.repeat(50));
        console.log(`✅ Exitosos: ${resultados.exitosos.length}`);
        console.log(`❌ Fallidos: ${resultados.fallidos.length}`);
        console.log(`⏭️ Saltados: ${resultados.saltados.length}`);

        // Estadísticas de CDN
        const subidos = resultados.exitosos.filter(r => r.uploaded);
        console.log(`☁️ Subidos a CDN: ${subidos.length}`);

        if (resultados.exitosos.length > 0) {
            console.log(`\n📁 Archivos procesados:`);
            resultados.exitosos.forEach(r => {
                const estado = r.uploaded ? '☁️ CDN' : '💾 Local';
                console.log(`   ${estado} ${r.nombre}`);
                if (r.uploaded) {
                    console.log(`      🔗 ${r.url}`);
                }
            });
        }

        if (resultados.fallidos.length > 0) {
            console.log(`\n❌ Errores:`);
            resultados.fallidos.forEach(r => {
                console.log(`   ${r.nombre}: ${r.error}`);
            });
        }
    }

    async verificarConfiguracion() {
        console.log(`🔍 Verificando configuración...`);
        
        // Verificar Docker
        try {
            await new Promise((resolve, reject) => {
                exec('docker --version', (error, stdout) => {
                    if (error) reject(error);
                    else {
                        console.log(`✅ ${stdout.trim()}`);
                        resolve();
                    }
                });
            });
        } catch (error) {
            throw new Error('Docker no está disponible');
        }

        // Verificar imagen Docker
        console.log(`📥 Verificando imagen: ${this.dockerImage}`);
        try {
            await new Promise((resolve, reject) => {
                exec(`docker pull ${this.dockerImage}`, (error) => {
                    if (error) reject(error);
                    else resolve();
                });
            });
            console.log(`✅ Imagen Docker lista`);
        } catch (error) {
            console.log(`⚠️ Error con imagen Docker: ${error.message}`);
        }

        // Verificar configuración de DO Spaces
        if (this.uploadAfterConvert) {
            try {
                console.log(`☁️ Verificando Digital Ocean Spaces...`);
                const files = await this.uploader.listFiles();
                console.log(`✅ Conexión a DO Spaces exitosa (${files.length} archivos)`);
            } catch (error) {
                console.log(`❌ Error conectando a DO Spaces: ${error.message}`);
                console.log(`   Verifica tus credenciales en upload-manager.js`);
            }
        }
    }
}

// Función principal
async function main() {
    const args = process.argv.slice(2);
    
    // Opciones por línea de comandos
    const opciones = {
        jsonFile: './mis-grabaciones.json',
        outputDir: './videos_bbb',
        uploadAfterConvert: true,
        keepLocalFiles: false, // Eliminar archivos locales después de subir
        soloPublicadas: true,
        iniciarDesde: 0
    };

    // Parsear argumentos
    args.forEach(arg => {
        if (arg.startsWith('--json=')) {
            opciones.jsonFile = arg.split('=')[1];
        } else if (arg.startsWith('--output=')) {
            opciones.outputDir = arg.split('=')[1];
        } else if (arg === '--no-upload') {
            opciones.uploadAfterConvert = false;
        } else if (arg === '--keep-files') {
            opciones.keepLocalFiles = true;
        } else if (arg.startsWith('--start=')) {
            opciones.iniciarDesde = parseInt(arg.split('=')[1]) || 0;
        } else if (arg === '--help') {
            console.log(`
🎯 CONVERTIDOR BBB CON SUBIDA A CDN

Uso: node convertir-y-subir.js [opciones]

Opciones:
  --json=archivo.json     Archivo JSON de grabaciones (default: grabaciones.json)
  --output=directorio     Directorio para archivos MP4 (default: ./videos_bbb)
  --no-upload            No subir a Digital Ocean Spaces
  --keep-files           Mantener archivos locales después de subir
  --start=N              Iniciar desde el ítem número N
  --help                 Mostrar esta ayuda

Ejemplos:
  node convertir-y-subir.js
  node convertir-y-subir.js --json=mis-grabaciones.json --no-upload
  node convertir-y-subir.js --start=10 --keep-files
            `);
            process.exit(0);
        }
    });

    if (!fs.existsSync(opciones.jsonFile)) {
        console.log(`❌ Archivo no encontrado: ${opciones.jsonFile}`);
        process.exit(1);
    }

    try {
        const converter = new BBBConverterWithUpload(opciones);
        
        console.log(`🚀 CONVERTIDOR BBB CON SUBIDA A CDN`);
        console.log(`=`.repeat(50));
        
        // Verificar configuración
        await converter.verificarConfiguracion();
        
        // Procesar todas las grabaciones
        await converter.procesarTodas({
            soloPublicadas: opciones.soloPublicadas,
            iniciarDesde: opciones.iniciarDesde
        });
        
        console.log(`\n🎉 Proceso completado!`);
        
    } catch (error) {
        console.log(`💥 Error fatal: ${error.message}`);
        process.exit(1);
    }
}

if (require.main === module) {
    main();
}

module.exports = { BBBConverterWithUpload };