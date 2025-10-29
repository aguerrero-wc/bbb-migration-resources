// convertir-masivo-docker.js
const fs = require('fs');
const { exec } = require('child_process');
const path = require('path');

class BBBDockerConverter {
    
    constructor(outputDir = './videos_convertidos') {
        this.outputDir = outputDir;
        this.dockerImage = 'fracpete/bbb-render:latest';
        
        // Crear directorio de salida si no existe
        if (!fs.existsSync(this.outputDir)) {
            fs.mkdirSync(this.outputDir, { recursive: true });
        }
    }

    /**
     * Limpia el nombre para uso como archivo
     */
    limpiarNombreArchivo(nombre) {
        return nombre
            .replace(/[<>:"/\\|?*]/g, '') // Caracteres inválidos
            .replace(/\s+/g, '_') // Espacios por guiones bajos
            .substring(0, 80) // Limitar longitud
            .trim();
    }

    /**
     * Convierte una grabación usando Docker
     */
    async convertirGrabacion(url, nombreOriginal, index) {
        const nombreLimpio = this.limpiarNombreArchivo(nombreOriginal);
        const nombreArchivo = `${String(index + 1).padStart(3, '0')}_${nombreLimpio}`;
        
        // Comando Docker
        const comando = `docker run --rm -u $(id -u):$(id -g) ` +
                       `-v "${path.resolve(this.outputDir)}":/workspace ` +
                       `-t ${this.dockerImage} ` +
                       `bbbr_convert -u "${url}" -n "${nombreArchivo}"`;

        console.log(`\n🔄 Convirtiendo [${index + 1}]: ${nombreOriginal}`);
        console.log(`📁 Archivo: ${nombreArchivo}.mp4`);
        
        return new Promise((resolve, reject) => {
            const proceso = exec(comando, { 
                maxBuffer: 1024 * 1024 * 50, // 50MB buffer
                timeout: 1800000 // 30 minutos timeout
            });

            proceso.stdout.on('data', (data) => {
                process.stdout.write(data);
            });

            proceso.stderr.on('data', (data) => {
                process.stderr.write(data);
            });

            proceso.on('close', (code) => {
                if (code === 0) {
                    console.log(`✅ Completado: ${nombreArchivo}.mp4`);
                    resolve({ success: true, file: `${nombreArchivo}.mp4` });
                } else {
                    console.log(`❌ Error en: ${nombreOriginal} (código: ${code})`);
                    resolve({ success: false, error: `Exit code: ${code}` });
                }
            });

            proceso.on('error', (error) => {
                console.log(`💥 Error ejecutando: ${error.message}`);
                resolve({ success: false, error: error.message });
            });
        });
    }

    /**
     * Convierte todas las grabaciones del JSON
     */
    async convertirTodas(archivoJSON, opciones = {}) {
        const {
            soloPublicadas = true,
            saltarExistentes = true,
            maxConcurrentes = 1, // Docker puede ser pesado, mejor de a 1
            filtroNombre = null
        } = opciones;

        try {
            // Leer JSON
            const datos = JSON.parse(fs.readFileSync(archivoJSON, 'utf8'));
            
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

            // Verificar que tienen URLs
            grabaciones = grabaciones.filter(g => 
                g.enlaces && g.enlaces.length > 0 && g.enlaces[0].url
            );

            console.log(`📊 RESUMEN DE CONVERSIÓN`);
            console.log(`Total grabaciones en JSON: ${datos.grabaciones.length}`);
            console.log(`Grabaciones a convertir: ${grabaciones.length}`);
            console.log(`Directorio destino: ${path.resolve(this.outputDir)}`);
            console.log(`Imagen Docker: ${this.dockerImage}`);

            // Verificar Docker
            console.log(`\n🐳 Verificando Docker...`);
            await this.verificarDocker();

            const resultados = {
                exitosos: [],
                fallidos: [],
                saltados: []
            };

            // Procesar grabaciones
            for (let i = 0; i < grabaciones.length; i++) {
                const grabacion = grabaciones[i];
                const url = grabacion.enlaces[0].url;
                const nombreArchivo = `${String(i + 1).padStart(3, '0')}_${this.limpiarNombreArchivo(grabacion.nombre)}.mp4`;
                const rutaCompleta = path.join(this.outputDir, nombreArchivo);

                // Saltar si ya existe
                if (saltarExistentes && fs.existsSync(rutaCompleta)) {
                    console.log(`⏭️  Saltando [${i + 1}]: ${grabacion.nombre} (ya existe)`);
                    resultados.saltados.push(grabacion.nombre);
                    continue;
                }

                try {
                    const resultado = await this.convertirGrabacion(url, grabacion.nombre, i);
                    
                    if (resultado.success) {
                        resultados.exitosos.push({
                            nombre: grabacion.nombre,
                            archivo: resultado.file
                        });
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

                // Pequeña pausa entre conversiones
                if (i < grabaciones.length - 1) {
                    console.log(`⏳ Pausa de 5 segundos...`);
                    await new Promise(resolve => setTimeout(resolve, 5000));
                }
            }

            // Mostrar resumen final
            this.mostrarResumenFinal(resultados);
            
            return resultados;

        } catch (error) {
            console.error(`❌ Error: ${error.message}`);
            throw error;
        }
    }

    /**
     * Verifica que Docker esté disponible
     */
    async verificarDocker() {
        return new Promise((resolve, reject) => {
            exec('docker --version', (error, stdout) => {
                if (error) {
                    reject(new Error('Docker no está disponible. Instala Docker primero.'));
                } else {
                    console.log(`✅ ${stdout.trim()}`);
                    resolve();
                }
            });
        });
    }

    /**
     * Descarga la imagen Docker si no existe
     */
    async descargarImagen() {
        console.log(`🐳 Descargando imagen Docker: ${this.dockerImage}`);
        
        return new Promise((resolve, reject) => {
            const comando = `docker pull ${this.dockerImage}`;
            const proceso = exec(comando);

            proceso.stdout.on('data', (data) => {
                process.stdout.write(data);
            });

            proceso.on('close', (code) => {
                if (code === 0) {
                    console.log(`✅ Imagen descargada exitosamente`);
                    resolve();
                } else {
                    reject(new Error(`Error descargando imagen: código ${code}`));
                }
            });
        });
    }

    /**
     * Muestra resumen final
     */
    mostrarResumenFinal(resultados) {
        console.log(`\n📊 RESUMEN FINAL`);
        console.log(`=`.repeat(40));
        console.log(`✅ Exitosos: ${resultados.exitosos.length}`);
        console.log(`❌ Fallidos: ${resultados.fallidos.length}`);
        console.log(`⏭️  Saltados: ${resultados.saltados.length}`);

        if (resultados.exitosos.length > 0) {
            console.log(`\n📁 Archivos creados:`);
            resultados.exitosos.forEach(r => {
                console.log(`   ${r.archivo}`);
            });
        }

        if (resultados.fallidos.length > 0) {
            console.log(`\n❌ Errores:`);
            resultados.fallidos.forEach(r => {
                console.log(`   ${r.nombre}: ${r.error}`);
            });
        }

        console.log(`\n📂 Directorio: ${path.resolve(this.outputDir)}`);
    }
}

// Función principal
async function main() {
    const converter = new BBBDockerConverter('./videos_bbb');
    
    const archivoJSON = process.argv[2] || './mis-grabaciones.json';
    
    if (!fs.existsSync(archivoJSON)) {
        console.error(`❌ Archivo no encontrado: ${archivoJSON}`);
        console.log(`\nUso: node convertir-masivo-docker.js [archivo.json]`);
        process.exit(1);
    }

    try {
        // Verificar y descargar imagen Docker si es necesario
        await converter.descargarImagen();
        
        // Iniciar conversión
        console.log(`\n🚀 INICIANDO CONVERSIÓN MASIVA`);
        console.log(`Archivo fuente: ${archivoJSON}`);
        
        const opciones = {
            soloPublicadas: true,      // Solo grabaciones publicadas
            saltarExistentes: true,    // No reconvertir existentes
            maxConcurrentes: 1,        // Una conversión a la vez
            // filtroNombre: 'Sesión'  // Opcional: filtrar por nombre
        };
        
        await converter.convertirTodas(archivoJSON, opciones);
        
    } catch (error) {
        console.error(`💥 Error fatal: ${error.message}`);
        process.exit(1);
    }
}

// Ejecutar si es llamado directamente
if (require.main === module) {
    main();
}

module.exports = { BBBDockerConverter };