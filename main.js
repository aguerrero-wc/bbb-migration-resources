// obtener grabaciones de BigBlueButton

const { BigBlueButtonAPI } = require('./bbb-recordings-api');

// 🔧 CONFIGURACIÓN
const config = {
    serverUrl: process.env.SERVER_URL,  
    sharedSecret: process.env.SHARED_SECRET
};

/**
Obtener todas las grabaciones
 */
async function obtenerTodasLasGrabaciones() {
    try {
        const bbbAPI = new BigBlueButtonAPI(config.serverUrl, config.sharedSecret);
        
        console.log('📥 Obteniendo todas las grabaciones...');
        const grabaciones = await bbbAPI.getRecordings();
        
        console.log(`\n✅ Total de grabaciones encontradas: ${grabaciones.length}`);
        
        // Mostrar cada grabación con sus enlaces
        grabaciones.forEach((grabacion, index) => {
            console.log(`\n${index + 1}. 📹 ${grabacion.name || 'Sin título'}`);
            console.log(`   🆔 ID: ${grabacion.recordID}`);
            console.log(`   📅 Fecha: ${new Date(grabacion.startTime).toLocaleDateString()}`);
            console.log(`   🌐 Publicado: ${grabacion.published ? '✅ Sí' : '❌ No'}`);
            
            // Enlaces de reproducción
            console.log(`   🔗 Enlaces:`);
            grabacion.playback.forEach(formato => {
                console.log(`      • ${formato.type}: ${formato.url}`);
            });
        });
        
        return grabaciones;
        
    } catch (error) {
        console.error('❌ Error:', error.message);
        return [];
    }
}

/**
Obtener solo grabaciones publicadas
 */
async function obtenerGrabacionesPublicadas() {
    try {
        const bbbAPI = new BigBlueButtonAPI(config.serverUrl, config.sharedSecret);
        
        console.log('📥 Obteniendo grabaciones publicadas...');
        const grabaciones = await bbbAPI.getRecordings({ 
            state: 'published' 
        });
        
        console.log(`\n✅ Grabaciones publicadas: ${grabaciones.length}`);
        
        // Retornar solo la información esencial
        return grabaciones.map(grabacion => ({
            id: grabacion.recordID,
            nombre: grabacion.name,
            fechaInicio: new Date(grabacion.startTime).toLocaleString(),
            duracion: grabacion.playback[0]?.length || 0,
            enlacesPresentacion: grabacion.playback
                .filter(p => p.type === 'presentation')
                .map(p => p.url),
            enlacesPodcast: grabacion.playback
                .filter(p => p.type === 'podcast')
                .map(p => p.url)
        }));
        
    } catch (error) {
        console.error('❌ Error:', error.message);
        return [];
    }
}

/**
Buscar grabaciones por Meeting ID
 */
async function buscarPorMeetingID(meetingID) {
    try {
        const bbbAPI = new BigBlueButtonAPI(config.serverUrl, config.sharedSecret);
        
        console.log(`🔍 Buscando grabaciones para Meeting ID: ${meetingID}`);
        const grabaciones = await bbbAPI.getRecordings({ meetingID });
        
        if (grabaciones.length === 0) {
            console.log('❌ No se encontraron grabaciones para ese Meeting ID');
            return [];
        }
        
        console.log(`✅ Encontradas ${grabaciones.length} grabación(es)`);
        
        return grabaciones.map(grabacion => ({
            recordID: grabacion.recordID,
            name: grabacion.name,
            startTime: new Date(grabacion.startTime),
            playbackUrls: grabacion.playback.map(p => ({
                type: p.type,
                url: p.url
            }))
        }));
        
    } catch (error) {
        console.error('❌ Error:', error.message);
        return [];
    }
}

/**
Obtener solo las URLs de reproducción
 */
async function obtenerSoloURLs() {
    try {
        const bbbAPI = new BigBlueButtonAPI(config.serverUrl, config.sharedSecret);
        
        const urls = await bbbAPI.getRecordingUrls({ state: 'published' });
        
        console.log('\n📋 URLs de Reproducción:');
        console.log('=' .repeat(50));
        
        const urlList = [];
        
        urls.forEach((recording, index) => {
            console.log(`\n${index + 1}. ${recording.name}`);
            
            recording.urls.forEach(urlInfo => {
                console.log(`   ${urlInfo.type}: ${urlInfo.url}`);
                urlList.push({
                    recordingName: recording.name,
                    recordID: recording.recordID,
                    type: urlInfo.type,
                    url: urlInfo.url
                });
            });
        });
        
        return urlList;
        
    } catch (error) {
        console.error('❌ Error:', error.message);
        return [];
    }
}

/**
Exportar grabaciones a JSON
 */
async function exportarGrabacionesJSON(archivo = 'grabaciones.json') {
    try {
        const fs = require('fs');
        const bbbAPI = new BigBlueButtonAPI(config.serverUrl, config.sharedSecret);
        
        console.log('📥 Exportando grabaciones a JSON...');
        const grabaciones = await bbbAPI.getRecordings();
        
        // Crear estructura más simple para JSON
        const datosExport = {
            fechaExport: new Date().toISOString(),
            totalGrabaciones: grabaciones.length,
            grabaciones: grabaciones.map(g => ({
                id: g.recordID,
                meetingID: g.meetingID,
                nombre: g.name,
                publicado: g.published,
                estado: g.state,
                fechaInicio: new Date(g.startTime).toISOString(),
                fechaFin: new Date(g.endTime).toISOString(),
                participantes: g.participants,
                duracion: g.playback[0]?.length || 0,
                enlaces: g.playback.map(p => ({
                    tipo: p.type,
                    url: p.url,
                    duracion: p.length
                })),
                metadata: g.metadata || {}
            }))
        };
        
        fs.writeFileSync(archivo, JSON.stringify(datosExport, null, 2));
        console.log(`✅ Grabaciones exportadas a: ${archivo}`);
        
        return datosExport;
        
    } catch (error) {
        console.error('❌ Error exportando:', error.message);
        return null;
    }
}

// 🚀 EJECUTAR EJEMPLOS
async function main() {
    console.log('🎬 EJEMPLOS DE USO - BigBlueButton Recordings API');
    console.log('=' .repeat(60));



    try {
        // Ejemplo 1: Todas las grabaciones
        console.log('\n1️⃣  TODAS LAS GRABACIONES');
        console.log('-'.repeat(30));
        await obtenerTodasLasGrabaciones();

        // Ejemplo 2: Solo publicadas
        console.log('\n2️⃣  GRABACIONES PUBLICADAS');
        console.log('-'.repeat(30));
        const publicadas = await obtenerGrabacionesPublicadas();
        console.log('Grabaciones publicadas:', publicadas.length);

        // Ejemplo 3: Solo URLs
        console.log('\n3️⃣  SOLO URLs DE REPRODUCCIÓN');
        console.log('-'.repeat(30));
        const urls = await obtenerSoloURLs();
        console.log(`Total URLs encontradas: ${urls.length}`);

        // Ejemplo 4: Exportar a JSON
        console.log('\n4️⃣  EXPORTAR A JSON');
        console.log('-'.repeat(30));
        await exportarGrabacionesJSON('mis-grabaciones.json');

        // Ejemplo 5: Buscar por Meeting ID específico (opcional)
        // await buscarPorMeetingID('mi-meeting-id');

    } catch (error) {
        console.error('💥 Error en main:', error.message);
    }
}

// Ejecutar si es el archivo principal
if (require.main === module) {
    main();
}

module.exports = {
    obtenerTodasLasGrabaciones,
    obtenerGrabacionesPublicadas,
    buscarPorMeetingID,
    obtenerSoloURLs,
    exportarGrabacionesJSON
};