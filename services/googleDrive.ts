import { GOOGLE_DRIVE_CONFIG } from '../constants';

const FILE_NAME = 'irontrack_backup.json';

// Simple interface for Google APIs to avoid complex TS setup without npm
declare global {
  interface Window {
    gapi: any;
    google: any;
  }
}

export const GoogleDriveService = {
  isConfigured: () => {
    // Se requiere al menos el Client ID. La API Key es opcional (aunque recomendada).
    return !!GOOGLE_DRIVE_CONFIG.CLIENT_ID;
  },

  initClient: async () => {
    if (!GoogleDriveService.isConfigured()) return;
    
    return new Promise<void>((resolve, reject) => {
        const checkGapi = setInterval(() => {
            if (window.gapi) {
                clearInterval(checkGapi);
                window.gapi.load('client', async () => {
                    try {
                        const initConfig: any = {
                            discoveryDocs: GOOGLE_DRIVE_CONFIG.DISCOVERY_DOCS,
                        };
                        // Solo añadimos apiKey si existe
                        if (GOOGLE_DRIVE_CONFIG.API_KEY) {
                            initConfig.apiKey = GOOGLE_DRIVE_CONFIG.API_KEY;
                        }

                        await window.gapi.client.init(initConfig);
                        resolve();
                    } catch (err) {
                        reject(err);
                    }
                });
            }
        }, 100);
    });
  },

  signIn: async (): Promise<string> => {
    return new Promise((resolve, reject) => {
        if (!window.google) {
            reject("Google Scripts not loaded");
            return;
        }
        
        const tokenClient = window.google.accounts.oauth2.initTokenClient({
            client_id: GOOGLE_DRIVE_CONFIG.CLIENT_ID,
            scope: GOOGLE_DRIVE_CONFIG.SCOPES,
            callback: (resp: any) => {
                if (resp.error) {
                    reject(resp);
                } else {
                    // CRÍTICO: Guardar el token en gapi.client para que las llamadas subsiguientes funcionen
                    if (window.gapi.client) {
                        window.gapi.client.setToken(resp);
                    }
                    resolve(resp.access_token);
                }
            },
        });
        
        // Usar prompt: 'consent' fuerza la pantalla de consentimiento si es necesario
        // y ayuda a recuperar sesiones.
        tokenClient.requestAccessToken({ prompt: 'consent' });
    });
  },

  findBackupFile: async () => {
    try {
        const q = `'${GOOGLE_DRIVE_CONFIG.FOLDER_ID}' in parents and name = '${FILE_NAME}' and trashed = false`;
        const response = await window.gapi.client.drive.files.list({
            q: q,
            fields: 'files(id, name, modifiedTime)',
            spaces: 'drive',
        });
        const files = response.result.files;
        return files && files.length > 0 ? files[0] : null;
    } catch (e) {
        console.error("Error finding file", e);
        throw e;
    }
  },

  uploadFile: async (content: string) => {
    try {
        const existingFile = await GoogleDriveService.findBackupFile();
        
        const fileContent = new Blob([content], { type: 'application/json' });
        const metadata = {
            name: FILE_NAME,
            mimeType: 'application/json',
            parents: existingFile ? undefined : [GOOGLE_DRIVE_CONFIG.FOLDER_ID]
        };

        // Obtener el token almacenado en gapi.client
        const tokenObj = window.gapi.client.getToken();
        if (!tokenObj) throw new Error("No hay sesión activa");
        const accessToken = tokenObj.access_token;

        const form = new FormData();
        form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
        form.append('file', fileContent);

        const method = existingFile ? 'PATCH' : 'POST';
        const url = existingFile 
            ? `https://www.googleapis.com/upload/drive/v3/files/${existingFile.id}?uploadType=multipart`
            : 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart';

        const response = await fetch(url, {
            method: method,
            headers: new Headers({ 'Authorization': 'Bearer ' + accessToken }),
            body: form
        });
        
        if (!response.ok) throw new Error("Upload failed");
        return await response.json();
    } catch (e) {
        console.error("Upload error", e);
        throw e;
    }
  },

  downloadFile: async () => {
      const existingFile = await GoogleDriveService.findBackupFile();
      if (!existingFile) throw new Error("No se encontró el archivo de backup en la carpeta especificada.");

      const response = await window.gapi.client.drive.files.get({
          fileId: existingFile.id,
          alt: 'media'
      });
      
      return response.result; // The content (JSON)
  }
};