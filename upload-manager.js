// upload-manager.js
const AWS = require('aws-sdk');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
require('dotenv').config();

class DigitalOceanUploader {
    constructor() {
        // Configuración de Digital Ocean Spaces
        this.spacesEndpoint = new AWS.Endpoint('sfo3.digitaloceanspaces.com');
        this.s3 = new AWS.S3({
            endpoint: this.spacesEndpoint,
            accessKeyId: process.env.DO_ACCESS_KEY_ID,
            secretAccessKey: process.env.DO_SECRET_ACCESS_KEY,
            region: 'sfo3'
        });
        
        this.bucketName = 'record-bbb-v26';
        this.cdnUrl = 'https://record-bbb-v26.sfo3.cdn.digitaloceanspaces.com';
        
        // Para tracking de uploads
        this.uploadLog = './uploads_log.json';
        this.loadUploadHistory();
    }

    /**
     * Carga el historial de uploads
     */
    loadUploadHistory() {
        try {
            if (fs.existsSync(this.uploadLog)) {
                const data = fs.readFileSync(this.uploadLog, 'utf8');
                this.uploads = JSON.parse(data);
            } else {
                this.uploads = {};
            }
        } catch (error) {
            console.log('Error cargando historial de uploads:', error.message);
            this.uploads = {};
        }
    }

    /**
     * Guarda el historial de uploads
     */
    saveUploadHistory() {
        try {
            fs.writeFileSync(this.uploadLog, JSON.stringify(this.uploads, null, 2));
        } catch (error) {
            console.log('Error guardando historial:', error.message);
        }
    }

    /**
     * Genera un hash MD5 del archivo para verificación
     */
    generateFileHash(filePath) {
        const fileBuffer = fs.readFileSync(filePath);
        return crypto.createHash('md5').update(fileBuffer).digest('hex');
    }

    /**
     * Genera nombre único para el archivo en Spaces
     */
    generateSpacesKey(originalFileName, recordId) {
        const timestamp = new Date().toISOString().slice(0, 10); // YYYY-MM-DD
        const cleanName = originalFileName
            .replace(/[^a-zA-Z0-9.-]/g, '_')
            .replace(/_+/g, '_')
            .toLowerCase();
        
        return `bbb-recordings/${timestamp}/${recordId}_${cleanName}`;
    }

    /**
     * Sube un archivo MP4 a Digital Ocean Spaces
     */
    async uploadMP4(filePath, recordId, originalName) {
        try {
            // Verificar que el archivo existe
            if (!fs.existsSync(filePath)) {
                throw new Error(`Archivo no encontrado: ${filePath}`);
            }

            const fileName = path.basename(filePath);
            const fileSize = fs.statSync(filePath).size;
            const fileSizeMB = (fileSize / (1024 * 1024)).toFixed(2);
            
            console.log(`📤 Subiendo: ${fileName} (${fileSizeMB} MB)`);

            // Generar key único
            const spacesKey = this.generateSpacesKey(fileName, recordId);
            
            // Verificar si ya fue subido
            if (this.uploads[recordId] && this.uploads[recordId].uploaded) {
                console.log(`⏭️ Ya subido: ${recordId}`);
                return {
                    success: true,
                    url: this.uploads[recordId].url,
                    cached: true
                };
            }

            // Leer archivo
            const fileContent = fs.readFileSync(filePath);
            const fileHash = this.generateFileHash(filePath);

            // Parámetros de upload
            const uploadParams = {
                Bucket: this.bucketName,
                Key: spacesKey,
                Body: fileContent,
                ACL: 'public-read',
                ContentType: 'video/mp4',
                Metadata: {
                    'original-name': originalName,
                    'record-id': recordId,
                    'file-hash': fileHash,
                    'upload-date': new Date().toISOString()
                }
            };

            console.log(`🌐 Subiendo a: ${spacesKey}`);

            // Subir archivo con progreso
            const upload = this.s3.upload(uploadParams);
            
            upload.on('httpUploadProgress', (progress) => {
                const percent = Math.round((progress.loaded / progress.total) * 100);
                process.stdout.write(`\r📊 Progreso: ${percent}% (${(progress.loaded / (1024 * 1024)).toFixed(1)} MB)`);
            });

            const result = await upload.promise();
            console.log(`\n✅ Upload exitoso!`);

            // URL del CDN
            const cdnUrl = `${this.cdnUrl}/${spacesKey}`;
            
            // Guardar en historial
            this.uploads[recordId] = {
                originalFile: fileName,
                originalName: originalName,
                spacesKey: spacesKey,
                url: cdnUrl,
                fileSize: fileSize,
                fileHash: fileHash,
                uploadDate: new Date().toISOString(),
                uploaded: true
            };
            
            this.saveUploadHistory();

            return {
                success: true,
                url: cdnUrl,
                size: fileSizeMB,
                key: spacesKey
            };

        } catch (error) {
            console.log(`❌ Error subiendo archivo: ${error.message}`);
            
            // Guardar error en historial
            this.uploads[recordId] = {
                originalFile: path.basename(filePath),
                originalName: originalName,
                error: error.message,
                uploadDate: new Date().toISOString(),
                uploaded: false
            };
            
            this.saveUploadHistory();

            return {
                success: false,
                error: error.message
            };
        }
    }

    /**
     * Verifica si un archivo existe en Spaces
     */
    async fileExists(spacesKey) {
        try {
            await this.s3.headObject({
                Bucket: this.bucketName,
                Key: spacesKey
            }).promise();
            return true;
        } catch (error) {
            return false;
        }
    }

    /**
     * Lista archivos en Spaces
     */
    async listFiles(prefix = 'bbb-recordings/') {
        try {
            const params = {
                Bucket: this.bucketName,
                Prefix: prefix,
                MaxKeys: 1000
            };

            const result = await this.s3.listObjectsV2(params).promise();
            return result.Contents.map(obj => ({
                key: obj.Key,
                size: obj.Size,
                lastModified: obj.LastModified,
                url: `${this.cdnUrl}/${obj.Key}`
            }));
        } catch (error) {
            console.log('Error listando archivos:', error.message);
            return [];
        }
    }
}

/**
 * Actualiza el CSV con las URLs del CDN
 */
class CSVUpdater {
    constructor() {
        this.uploader = new DigitalOceanUploader();
    }

    /**
     * Actualiza el JSON original con URLs de CDN
     */
    updateJSONWithCDN(jsonFile, outputFile = null) {
        try {
            const outputPath = outputFile || jsonFile.replace('.json', '_with_cdn.json');
            
            // Leer JSON original
            const data = JSON.parse(fs.readFileSync(jsonFile, 'utf8'));
            
            // Agregar URLs de CDN a cada grabación
            data.grabaciones = data.grabaciones.map(grabacion => {
                const upload = this.uploader.uploads[grabacion.id];
                
                return {
                    ...grabacion,
                    cdn: {
                        uploaded: upload ? upload.uploaded : false,
                        url: upload && upload.uploaded ? upload.url : null,
                        uploadDate: upload ? upload.uploadDate : null,
                        fileSize: upload ? upload.fileSize : null,
                        error: upload && !upload.uploaded ? upload.error : null
                    }
                };
            });

            // Agregar metadata de upload
            data.uploadInfo = {
                lastUpdate: new Date().toISOString(),
                totalUploaded: Object.values(this.uploader.uploads).filter(u => u.uploaded).length,
                totalFailed: Object.values(this.uploader.uploads).filter(u => !u.uploaded).length
            };

            // Guardar JSON actualizado
            fs.writeFileSync(outputPath, JSON.stringify(data, null, 2));
            console.log(`📄 JSON actualizado: ${outputPath}`);
            
            return outputPath;
        } catch (error) {
            console.log('Error actualizando JSON:', error.message);
            return null;
        }
    }

    /**
     * Genera CSV con columnas de CDN
     */
    generateCSVWithCDN(jsonFile, csvFile = null) {
        try {
            const csvPath = csvFile || jsonFile.replace('.json', '_with_cdn.csv');
            const data = JSON.parse(fs.readFileSync(jsonFile, 'utf8'));

            // Headers del CSV con columnas CDN
            const headers = [
                'Record ID',
                'Meeting ID',
                'Nombre de la Sesión',
                'Estado',
                'Publicado',
                'Fecha Inicio',
                'Fecha Fin',
                'Participantes',
                'Duración (min)',
                'URL Reproducción Original',
                'CDN Subido',
                'URL CDN',
                'Tamaño Archivo (MB)',
                'Fecha Upload'
            ];

            const rows = [headers.join(',')];

            data.grabaciones.forEach(grabacion => {
                const upload = this.uploader.uploads[grabacion.id];
                const fechaInicio = new Date(grabacion.fechaInicio).toLocaleString();
                
                const row = [
                    `"${grabacion.id}"`,
                    `"${grabacion.meetingID}"`,
                    `"${grabacion.nombre}"`,
                    grabacion.estado,
                    grabacion.publicado ? 'Si' : 'No',
                    `"${fechaInicio}"`,
                    `"${new Date(grabacion.fechaFin).toLocaleString()}"`,
                    grabacion.participantes,
                    grabacion.duracion,
                    grabacion.enlaces && grabacion.enlaces[0] ? `"${grabacion.enlaces[0].url}"` : '',
                    upload && upload.uploaded ? 'Si' : 'No',
                    upload && upload.uploaded ? `"${upload.url}"` : '',
                    upload && upload.fileSize ? (upload.fileSize / (1024 * 1024)).toFixed(2) : '',
                    upload && upload.uploadDate ? `"${new Date(upload.uploadDate).toLocaleString()}"` : ''
                ];

                rows.push(row.join(','));
            });

            fs.writeFileSync(csvPath, rows.join('\n'));
            console.log(`📊 CSV con CDN generado: ${csvPath}`);
            
            return csvPath;
        } catch (error) {
            console.log('Error generando CSV:', error.message);
            return null;
        }
    }
}

// Función para uso directo
async function uploadAndUpdateCSV(mp4File, recordId, originalName, jsonFile) {
    const uploader = new DigitalOceanUploader();
    const csvUpdater = new CSVUpdater();
    
    try {
        console.log(`\n🚀 Procesando: ${originalName}`);
        
        // Subir archivo
        const uploadResult = await uploader.uploadMP4(mp4File, recordId, originalName);
        
        if (uploadResult.success) {
            console.log(`✅ Subido exitosamente: ${uploadResult.url}`);
        } else {
            console.log(`❌ Error en upload: ${uploadResult.error}`);
        }

        // Actualizar archivos
        const updatedJSON = csvUpdater.updateJSONWithCDN(jsonFile);
        const updatedCSV = csvUpdater.generateCSVWithCDN(jsonFile);

        return {
            uploaded: uploadResult.success,
            url: uploadResult.url,
            jsonFile: updatedJSON,
            csvFile: updatedCSV
        };
        
    } catch (error) {
        console.log('Error en proceso:', error.message);
        return { uploaded: false, error: error.message };
    }
}

module.exports = {
    DigitalOceanUploader,
    CSVUpdater,
    uploadAndUpdateCSV
};

// Ejemplo de uso directo
if (require.main === module) {
    async function test() {
        const uploader = new DigitalOceanUploader();
        
        // Listar archivos existentes
        console.log('📁 Archivos en Spaces:');
        const files = await uploader.listFiles();
        files.forEach(file => {
            console.log(`${file.key} (${(file.size / (1024 * 1024)).toFixed(2)} MB)`);
        });
        
        // Ejemplo de upload
        // await uploadAndUpdateCSV('./video.mp4', 'record-id-123', 'Mi Video', './grabaciones.json');
    }
    
    // test();
}