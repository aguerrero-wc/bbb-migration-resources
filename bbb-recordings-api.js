require('dotenv').config();
const crypto = require('crypto');
const https = require('https');
const http = require('http');
const { DOMParser } = require('xmldom');

class BigBlueButtonAPI {
    constructor(serverUrl, sharedSecret) {
        this.serverUrl = serverUrl.endsWith('/') ? serverUrl.slice(0, -1) : serverUrl;
        this.sharedSecret = sharedSecret;
        this.apiEndpoint = `${this.serverUrl}/bigbluebutton/api`;
    }

    /**
     * Genera el checksum SHA-1 requerido por la API de BigBlueButton
     * @param {string} callName - Nombre de la llamada API (ej: 'getRecordings')
     * @param {string} queryString - Parámetros de la query string
     * @returns {string} Checksum SHA-1
     */
    generateChecksum(callName, queryString = '') {
        const stringToHash = callName + queryString + this.sharedSecret;
        return crypto.createHash('sha1').update(stringToHash).digest('hex');
    }

    /**
     * Realiza una petición HTTP/HTTPS
     * @param {string} url - URL completa a llamar
     * @returns {Promise<string>} Respuesta del servidor
     */
    makeRequest(url) {
        return new Promise((resolve, reject) => {
            const isHttps = url.startsWith('https://');
            const client = isHttps ? https : http;

            client.get(url, (res) => {
                let data = '';

                res.on('data', (chunk) => {
                    data += chunk;
                });

                res.on('end', () => {
                    resolve(data);
                });
            }).on('error', (err) => {
                reject(err);
            });
        });
    }

    /**
     * Parsea la respuesta XML de getRecordings
     * @param {string} xmlData - Datos XML de la respuesta
     * @returns {object} Datos parseados de las grabaciones
     */
    parseRecordingsXML(xmlData) {
        const parser = new DOMParser();
        const xmlDoc = parser.parseFromString(xmlData, 'text/xml');
        
        const returnCode = xmlDoc.getElementsByTagName('returncode')[0]?.textContent;
        
        if (returnCode !== 'SUCCESS') {
            const message = xmlDoc.getElementsByTagName('message')[0]?.textContent || 'Error desconocido';
            throw new Error(`API Error: ${message}`);
        }

        const recordings = [];
        const recordingElements = xmlDoc.getElementsByTagName('recording');

        for (let i = 0; i < recordingElements.length; i++) {
            const recording = recordingElements[i];
            
            const recordData = {
                recordID: this.getElementText(recording, 'recordID'),
                meetingID: this.getElementText(recording, 'meetingID'),
                internalMeetingID: this.getElementText(recording, 'internalMeetingID'),
                name: this.getElementText(recording, 'name'),
                published: this.getElementText(recording, 'published') === 'true',
                state: this.getElementText(recording, 'state'),
                startTime: parseInt(this.getElementText(recording, 'startTime')),
                endTime: parseInt(this.getElementText(recording, 'endTime')),
                participants: parseInt(this.getElementText(recording, 'participants')),
                playback: []
            };

            // Obtener URLs de reproducción
            const playbackElements = recording.getElementsByTagName('format');
            for (let j = 0; j < playbackElements.length; j++) {
                const format = playbackElements[j];
                const playbackData = {
                    type: this.getElementText(format, 'type'),
                    url: this.getElementText(format, 'url'),
                    length: parseInt(this.getElementText(format, 'length')),
                    processingTime: parseInt(this.getElementText(format, 'processingTime'))
                };

                // Obtener preview/thumbnails si existen
                const previewElement = format.getElementsByTagName('preview')[0];
                if (previewElement) {
                    const images = previewElement.getElementsByTagName('image');
                    playbackData.preview = [];
                    for (let k = 0; k < images.length; k++) {
                        playbackData.preview.push({
                            url: images[k].textContent,
                            alt: images[k].getAttribute('alt'),
                            width: images[k].getAttribute('width'),
                            height: images[k].getAttribute('height')
                        });
                    }
                }

                recordData.playback.push(playbackData);
            }

            // Obtener metadata si existe
            const metadataElement = recording.getElementsByTagName('metadata')[0];
            if (metadataElement) {
                recordData.metadata = {};
                const metadataChildren = metadataElement.childNodes;
                for (let j = 0; j < metadataChildren.length; j++) {
                    const node = metadataChildren[j];
                    if (node.nodeType === 1) { // Element node
                        recordData.metadata[node.nodeName] = node.textContent;
                    }
                }
            }

            recordings.push(recordData);
        }

        return recordings;
    }

    /**
     * Obtiene el contenido de texto de un elemento XML
     * @param {Element} parent - Elemento padre
     * @param {string} tagName - Nombre del tag a buscar
     * @returns {string} Contenido del elemento o string vacío
     */
    getElementText(parent, tagName) {
        const element = parent.getElementsByTagName(tagName)[0];
        return element ? element.textContent : '';
    }

    /**
     * Obtiene todas las grabaciones del servidor BigBlueButton
     * @param {object} options - Opciones para filtrar grabaciones
     * @param {string} options.meetingID - ID específico de meeting (opcional)
     * @param {string} options.recordID - ID específico de grabación (opcional)
     * @param {string} options.state - Estado de la grabación (opcional)
     * @param {number} options.offset - Offset para paginación (opcional)
     * @param {number} options.limit - Límite de resultados (opcional)
     * @returns {Promise<Array>} Array de grabaciones con sus datos y URLs
     */
    async getRecordings(options = {}) {
        try {
            // Construir parámetros de query
            const params = new URLSearchParams();
            
            if (options.meetingID) {
                params.append('meetingID', options.meetingID);
            }
            if (options.recordID) {
                params.append('recordID', options.recordID);
            }
            if (options.state) {
                params.append('state', options.state);
            }
            if (options.offset !== undefined) {
                params.append('offset', options.offset.toString());
            }
            if (options.limit !== undefined) {
                params.append('limit', options.limit.toString());
            }

            const queryString = params.toString();
            const checksum = this.generateChecksum('getRecordings', queryString);
            
            // Construir URL completa
            let fullUrl = `${this.apiEndpoint}/getRecordings`;
            if (queryString) {
                fullUrl += `?${queryString}&checksum=${checksum}`;
            } else {
                fullUrl += `?checksum=${checksum}`;
            }

            console.log('🔗 Llamando a:', fullUrl.replace(this.sharedSecret, '[SECRET]'));

            // Realizar petición
            const xmlResponse = await this.makeRequest(fullUrl);
            
            // Parsear respuesta
            const recordings = this.parseRecordingsXML(xmlResponse);
            
            console.log(`✅ Se encontraron ${recordings.length} grabaciones`);
            
            return recordings;

        } catch (error) {
            console.error('❌ Error obteniendo grabaciones:', error.message);
            throw error;
        }
    }

    /**
     * Muestra un resumen de todas las grabaciones
     * @param {Array} recordings - Array de grabaciones
     */
    displayRecordingsSummary(recordings) {
        console.log('\n📊 RESUMEN DE GRABACIONES');
        console.log('=' .repeat(50));

        if (recordings.length === 0) {
            console.log('No se encontraron grabaciones.');
            return;
        }

        recordings.forEach((recording, index) => {
            console.log(`\n${index + 1}. 📹 ${recording.name || 'Sin nombre'}`);
            console.log(`   📋 Record ID: ${recording.recordID}`);
            console.log(`   🆔 Meeting ID: ${recording.meetingID}`);
            console.log(`   📅 Inicio: ${new Date(recording.startTime).toLocaleString()}`);
            console.log(`   ⏱️  Fin: ${new Date(recording.endTime).toLocaleString()}`);
            console.log(`   👥 Participantes: ${recording.participants}`);
            console.log(`   🔄 Estado: ${recording.state}`);
            console.log(`   🌐 Publicado: ${recording.published ? 'Sí' : 'No'}`);
            
            console.log('   🎬 Enlaces de reproducción:');
            recording.playback.forEach((format, formatIndex) => {
                console.log(`      ${formatIndex + 1}. ${format.type.toUpperCase()}: ${format.url}`);
                if (format.length > 0) {
                    console.log(`         ⏱️ Duración: ${Math.floor(format.length / 60)}:${(format.length % 60).toString().padStart(2, '0')} min`);
                }
            });

            if (recording.metadata && Object.keys(recording.metadata).length > 0) {
                console.log('   📝 Metadata:');
                Object.entries(recording.metadata).forEach(([key, value]) => {
                    console.log(`      ${key}: ${value}`);
                });
            }
        });
    }

    /**
     * Obtiene solo las URLs de reproducción de todas las grabaciones
     * @param {object} options - Opciones de filtrado
     * @returns {Promise<Array>} Array de objetos con información básica y URLs
     */
    async getRecordingUrls(options = {}) {
        try {
            const recordings = await this.getRecordings(options);
            
            return recordings.map(recording => ({
                recordID: recording.recordID,
                meetingID: recording.meetingID,
                name: recording.name,
                published: recording.published,
                state: recording.state,
                urls: recording.playback.map(format => ({
                    type: format.type,
                    url: format.url,
                    length: format.length
                }))
            }));

        } catch (error) {
            console.error('❌ Error obteniendo URLs de grabaciones:', error.message);
            throw error;
        }
    }
}

// Ejemplo de uso
async function main() {
    // ⚙️ CONFIGURACIÓN - Reemplaza estos valores con los de tu servidor
    const SERVER_URL = process.env.SERVER_URL; // URL de tu servidor BigBlueButton
    const SHARED_SECRET = process.env.SHARED_SECRET;   // Tu secret compartido

    try {
        // Crear instancia de la API
        const bbbAPI = new BigBlueButtonAPI(SERVER_URL, SHARED_SECRET);

        console.log('🚀 Obteniendo todas las grabaciones...\n');

        // Obtener todas las grabaciones
        const allRecordings = await bbbAPI.getRecordings();

        // Mostrar resumen
        bbbAPI.displayRecordingsSummary(allRecordings);

        // Ejemplo: Obtener solo grabaciones publicadas
        console.log('\n\n🔍 Obteniendo solo grabaciones publicadas...');
        const publishedRecordings = await bbbAPI.getRecordings({ 
            state: 'published' 
        });

        console.log(`📊 Grabaciones publicadas: ${publishedRecordings.length}`);

        // Ejemplo: Obtener solo URLs de reproducción
        console.log('\n\n📄 URLs de reproducción:');
        const recordingUrls = await bbbAPI.getRecordingUrls({ state: 'published' });
        
        recordingUrls.forEach((recording, index) => {
            console.log(`\n${index + 1}. ${recording.name}`);
            recording.urls.forEach(url => {
                console.log(`   ${url.type}: ${url.url}`);
            });
        });

        // Ejemplo con paginación
        console.log('\n\n📄 Ejemplo con paginación (primeros 5 registros):');
        const paginatedRecordings = await bbbAPI.getRecordings({ 
            limit: 5, 
            offset: 0 
        });
        
        console.log(`📊 Se obtuvieron ${paginatedRecordings.length} grabaciones (paginadas)`);

    } catch (error) {
        console.error('💥 Error en la aplicación:', error.message);
    }
}

// Exportar la clase para uso en otros módulos
module.exports = { BigBlueButtonAPI };

// Ejecutar ejemplo si este archivo es ejecutado directamente
if (require.main === module) {
    main();
}