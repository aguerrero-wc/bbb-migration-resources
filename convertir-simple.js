// convertir-simple.js
// Script directo para convertir JSON de BBB a CSV

const fs = require('fs');
require('dotenv').config();


function convertirJSONaCSV(archivoJSON, archivoCSV) {
    try {
        // Leer y parsear JSON
        const datos = JSON.parse(fs.readFileSync(archivoJSON, 'utf8'));
        
        if (!datos.grabaciones) {
            throw new Error('El JSON no contiene el campo "grabaciones"');
        }

        // Crear headers CSV
        const headers = [
            'Record ID',
            'Meeting ID', 
            'Nombre',
            'Estado',
            'Publicado',
            'Fecha Inicio',
            'Fecha Fin',
            'Participantes',
            'Duracion (min)',
            'URL Reproduccion',
            'Tipo'
        ].join(',');

        // Procesar grabaciones
        const filas = [headers];
        
        datos.grabaciones.forEach(grabacion => {
            // Información base
            const fechaInicio = new Date(grabacion.fechaInicio).toLocaleString();
            const fechaFin = new Date(grabacion.fechaFin).toLocaleString();
            
            const baseInfo = [
                `"${grabacion.id}"`,
                `"${grabacion.meetingID}"`,
                `"${grabacion.nombre}"`,
                grabacion.estado,
                grabacion.publicado ? 'Si' : 'No',
                `"${fechaInicio}"`,
                `"${fechaFin}"`,
                grabacion.participantes,
                grabacion.duracion
            ];

            // Agregar URLs si existen
            if (grabacion.enlaces && grabacion.enlaces.length > 0) {
                grabacion.enlaces.forEach(enlace => {
                    const fila = [...baseInfo, `"${enlace.url}"`, enlace.tipo];
                    filas.push(fila.join(','));
                });
            } else {
                const fila = [...baseInfo, '', ''];
                filas.push(fila.join(','));
            }
        });

        // Escribir CSV
        fs.writeFileSync(archivoCSV, filas.join('\n'), 'utf8');
        
        console.log(`Conversion completa: ${archivoCSV}`);
        console.log(`Total grabaciones: ${datos.grabaciones.length}`);
        console.log(`Filas CSV: ${filas.length - 1}`);
        
        return true;
        
    } catch (error) {
        console.error('Error:', error.message);
        return false;
    }
}

// Uso directo
const archivoEntrada = process.argv[2] || 'mis-grabaciones.json';
const archivoSalida = process.argv[3] || 'mis-grabaciones.csv';

if (!fs.existsSync(archivoEntrada)) {
    console.error(`Archivo no encontrado: ${archivoEntrada}`);
    console.log('Uso: node convertir-simple.js [archivo.json] [salida.csv]');
    process.exit(1);
}

convertirJSONaCSV(archivoEntrada, archivoSalida);