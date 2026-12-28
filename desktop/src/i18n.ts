import type { Lang } from './shared'

const en = {
  appName: 'Carrera Race Control',
  menuFile: 'File',
  menuView: 'View',
  menuWindow: 'Window',
  menuHelp: 'Help',
  openTv: 'Open TV window',
  openTvOn: 'Open TV window on...',
  closeTv: 'Close TV window',
  restartBackend: 'Restart backend',
  openDataFolder: 'Open data folder',
  openLogsFolder: 'Open logs folder',
  quit: 'Quit',
  reload: 'Reload',
  fullscreen: 'Toggle full screen',
  devTools: 'Developer tools',
  displayPrimary: 'primary',
  displayN: 'Display',
  startingTitle: 'Starting...',
  startingText: 'Starting the race server.',
  errorTitle: 'The race server is not running',
  errorText: 'It stopped unexpectedly. Restarting automatically...',
  failedText: 'The race server could not be started.',
  noDisplay: 'No such display.',
  config: 'Configuration...',
  importEnv: 'Import from .env file...',
  configTitle: 'Configuration',
  configIntro:
    'Everything the race server reads from the environment is set here. Empty fields use the default. Secrets are encrypted by Windows, never shown again and only handed to the race server.',
  configSecretSet: 'Configured',
  configSecretUnset: 'Not configured',
  configReplace: 'Type a new key to replace it',
  configClear: 'Remove',
  configReset: 'Reset to default',
  configDefault: 'Default',
  configDefaultNone: 'none',
  configDataDir: 'Data folder',
  configDataDirHelp: 'Managed by the app (database and speech cache).',
  configOpenFolder: 'Open folder',
  configImport: 'Import from .env file...',
  configSave: 'Save and restart server',
  configCancel: 'Close',
  configRestarting: 'Restarting the race server...',
  configRestarted: 'Saved. The race server is running again.',
  configRestartFailed: 'Saved, but the race server did not restart yet. It keeps retrying.',
  configUnavailable: 'Secure storage is not available on this system, so secrets cannot be saved.',
  configInvalid: 'Some values are not valid. Fix the fields marked in red.',
  configWriteFailed: 'Could not save the configuration.',
  importTitle: 'Import from .env file',
  importDone: 'Imported variables: {n}. Secrets were stored encrypted; the file was not kept.',
  importSkipped: 'Skipped (invalid or managed by the app): {list}',
  importNone: 'No known variables found in that file.',
  importFailed: 'Could not import the file.',
} as const

export type Dict = Record<keyof typeof en, string>

const it: Dict = {
  appName: 'Carrera Race Control',
  menuFile: 'File',
  menuView: 'Visualizza',
  menuWindow: 'Finestra',
  menuHelp: 'Aiuto',
  openTv: 'Apri finestra TV',
  openTvOn: 'Apri finestra TV su...',
  closeTv: 'Chiudi finestra TV',
  restartBackend: 'Riavvia il server',
  openDataFolder: 'Apri cartella dati',
  openLogsFolder: 'Apri cartella log',
  quit: 'Esci',
  reload: 'Ricarica',
  fullscreen: 'Schermo intero',
  devTools: 'Strumenti sviluppatore',
  displayPrimary: 'principale',
  displayN: 'Schermo',
  startingTitle: 'Avvio in corso...',
  startingText: 'Avvio del server di gara.',
  errorTitle: 'Il server di gara non è attivo',
  errorText: 'Si è fermato in modo imprevisto. Riavvio automatico...',
  failedText: 'Impossibile avviare il server di gara.',
  noDisplay: 'Schermo non trovato.',
  config: 'Configurazione...',
  importEnv: 'Importa da file .env...',
  configTitle: 'Configurazione',
  configIntro:
    'Qui si imposta tutto ciò che il server di gara legge dall’ambiente. I campi vuoti usano il valore predefinito. I segreti sono cifrati da Windows, non vengono più mostrati e sono passati solo al server di gara.',
  configSecretSet: 'Configurata',
  configSecretUnset: 'Non configurata',
  configReplace: 'Scrivi una nuova chiave per sostituirla',
  configClear: 'Rimuovi',
  configReset: 'Ripristina predefinito',
  configDefault: 'Predefinito',
  configDefaultNone: 'nessuno',
  configDataDir: 'Cartella dati',
  configDataDirHelp: 'Gestita dall’app (database e cache vocale).',
  configOpenFolder: 'Apri cartella',
  configImport: 'Importa da file .env...',
  configSave: 'Salva e riavvia il server',
  configCancel: 'Chiudi',
  configRestarting: 'Riavvio del server di gara...',
  configRestarted: 'Salvato. Il server di gara è di nuovo attivo.',
  configRestartFailed: 'Salvato, ma il server di gara non è ancora ripartito. Continua a riprovare.',
  configUnavailable: 'L’archivio sicuro non è disponibile su questo sistema, quindi i segreti non possono essere salvati.',
  configInvalid: 'Alcuni valori non sono validi. Correggi i campi in rosso.',
  configWriteFailed: 'Impossibile salvare la configurazione.',
  importTitle: 'Importa da file .env',
  importDone: 'Variabili importate: {n}. I segreti sono stati salvati cifrati; il file non è stato conservato.',
  importSkipped: 'Ignorate (non valide o gestite dall’app): {list}',
  importNone: 'Nessuna variabile nota trovata in quel file.',
  importFailed: 'Impossibile importare il file.',
}

const de: Dict = {
  appName: 'Carrera Race Control',
  menuFile: 'Datei',
  menuView: 'Ansicht',
  menuWindow: 'Fenster',
  menuHelp: 'Hilfe',
  openTv: 'TV-Fenster öffnen',
  openTvOn: 'TV-Fenster öffnen auf...',
  closeTv: 'TV-Fenster schließen',
  restartBackend: 'Server neu starten',
  openDataFolder: 'Datenordner öffnen',
  openLogsFolder: 'Protokollordner öffnen',
  quit: 'Beenden',
  reload: 'Neu laden',
  fullscreen: 'Vollbild ein/aus',
  devTools: 'Entwicklertools',
  displayPrimary: 'Hauptbildschirm',
  displayN: 'Bildschirm',
  startingTitle: 'Startet...',
  startingText: 'Der Rennserver wird gestartet.',
  errorTitle: 'Der Rennserver läuft nicht',
  errorText: 'Er wurde unerwartet beendet. Neustart läuft automatisch...',
  failedText: 'Der Rennserver konnte nicht gestartet werden.',
  noDisplay: 'Diesen Bildschirm gibt es nicht.',
  config: 'Konfiguration...',
  importEnv: 'Aus .env-Datei importieren...',
  configTitle: 'Konfiguration',
  configIntro:
    'Hier stellst du alles ein, was der Rennserver beim Start braucht. Leere Felder nutzen den Standardwert. Schlüssel werden verschlüsselt gespeichert, nie wieder angezeigt und nur an den Rennserver übergeben.',
  configSecretSet: 'Eingerichtet',
  configSecretUnset: 'Nicht eingerichtet',
  configReplace: 'Neuen Schlüssel eingeben, um ihn zu ersetzen',
  configClear: 'Entfernen',
  configReset: 'Auf Standard zurücksetzen',
  configDefault: 'Standard',
  configDefaultNone: 'leer',
  configDataDir: 'Datenordner',
  configDataDirHelp: 'Wird von der App verwaltet (Datenbank und Sprachausgabe-Cache).',
  configOpenFolder: 'Ordner öffnen',
  configImport: 'Aus .env-Datei importieren...',
  configSave: 'Speichern und Server neu starten',
  configCancel: 'Schließen',
  configRestarting: 'Der Rennserver startet neu...',
  configRestarted: 'Gespeichert. Der Rennserver läuft wieder.',
  configRestartFailed: 'Gespeichert, aber der Rennserver läuft noch nicht wieder. Es wird weiter versucht.',
  configUnavailable: 'Auf diesem System gibt es keinen sicheren Speicher, deshalb können keine Schlüssel gespeichert werden.',
  configInvalid: 'Einige Werte sind ungültig. Korrigiere die rot markierten Felder.',
  configWriteFailed: 'Die Konfiguration konnte nicht gespeichert werden.',
  importTitle: 'Aus .env-Datei importieren',
  importDone: 'Importierte Variablen: {n}. Schlüssel wurden verschlüsselt gespeichert, die Datei wurde nicht behalten.',
  importSkipped: 'Übersprungen (ungültig oder von der App verwaltet): {list}',
  importNone: 'In dieser Datei wurden keine bekannten Variablen gefunden.',
  importFailed: 'Die Datei konnte nicht importiert werden.',
}

const dicts: Record<Lang, Dict> = { en, it, de }

let current: Lang = 'en'

export function langFromLocale(locale: string): Lang {
  const lang = locale.toLowerCase().split(/[-_]/)[0]
  return isLang(lang) ? lang : 'en'
}

export function isLang(value: unknown): value is Lang {
  return typeof value === 'string' && Object.hasOwn(dicts, value)
}

export function setLang(lang: Lang): void {
  current = lang
}

export function getLang(): Lang {
  return current
}

export function t(key: keyof Dict): string {
  return dicts[current][key]
}

export function dict(): Dict {
  return dicts[current]
}
