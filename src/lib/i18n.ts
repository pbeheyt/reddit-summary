import type { LlmProviderPreset } from '@/lib/constants';

export type UiLocale = 'en' | 'fr' | 'es' | 'de';
export type UiLanguageSetting = 'auto' | UiLocale;

export const UI_LANGUAGE_OPTIONS: ReadonlyArray<{
  readonly value: UiLanguageSetting;
  readonly label: string;
}> = [
  { value: 'auto', label: 'Auto' },
  { value: 'en', label: 'English' },
  { value: 'fr', label: 'Français' },
  { value: 'es', label: 'Español' },
  { value: 'de', label: 'Deutsch' },
];

export interface SectionHeadings {
  readonly post: string;
  readonly link: string;
  readonly comments: string;
}

export interface UiMessages {
  readonly defaultPrompt: string;
  readonly sectionHeadings: SectionHeadings;
  readonly summarize: string;
  readonly stop: string;
  readonly show: string;
  readonly hide: string;
  readonly copy: string;
  readonly regenerate: string;
  readonly retry: string;
  readonly copyTooltip: string;
  readonly regenerateTooltip: string;
  readonly regenerateDirtyTooltip: string;
  readonly extractFailed: string;
  readonly copyFailed: string;
  readonly postExtractFailed: string;
  readonly connectionLost: string;
  readonly extractingPost: string;
  readonly postExtracted: string;
  readonly postExtractedWithComments: (count: number) => string;
  readonly readingLink: (domain: string) => string;
  readonly linkExtractFailed: (domain: string) => string;
  readonly loadingImage: string;
  readonly loadingImages: (count: number) => string;
  readonly imageReady: string;
  readonly imagesReady: (count: number) => string;
  readonly imagesUnavailable: string;
  readonly analyzingImagesAndPost: string;
  readonly summarizing: string;
  readonly unexpectedError: string;
  readonly modelsButton: string;
  readonly setupTitle: string;
  readonly setupAction: string;
  readonly sources: string;
  readonly comments: string;
  readonly externalLinks: string;
  readonly images: string;
  readonly instructions: string;
  readonly reset: string;
  readonly saved: string;
  readonly configureApiKey: string;
  readonly optionsSubtitle: string;
  readonly primaryModel: string;
  readonly fallbackModel: string;
  readonly provider: string;
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly model: string;
  readonly showKey: string;
  readonly hideKey: string;
  readonly swapModels: string;
  readonly saveModels: string;
  readonly permissionDenied: string;
  readonly saveFailed: string;
  readonly localPrivacyHint: string;
  readonly language: string;
  readonly verifying: string;
  readonly verifyOk: string;
  readonly verifyModelNotFound: string;
  readonly verifyInvalidKey: string;
  readonly verifyUnsupported: string;
  readonly verifyUnreachable: string;
  readonly verifyPermissionDenied: string;
  readonly verifyHttpError: (status: number) => string;
  readonly off: string;
  readonly customShort: string;
  readonly enableSlot: (title: string) => string;
  readonly tooltipTokens: (inStr: string, outStr: string) => string;
  readonly invalidBaseUrl: (role: 'primary' | 'fallback') => string;
  readonly missingProviderApiKey: (
    providerLabel: string,
    role: 'primary' | 'fallback'
  ) => string;
  readonly missingModelName: (role: 'primary' | 'fallback') => string;
}

const SUPPORTED_LOCALES: ReadonlySet<string> = new Set<UiLocale>([
  'en',
  'fr',
  'es',
  'de',
]);

const MESSAGES: Record<UiLocale, UiMessages> = {
  en: {
    defaultPrompt: 'Clear, concise, factual English.',
    sectionHeadings: {
      post: '### Post',
      link: '### Link',
      comments: '### Comments',
    },
    summarize: 'Summarize',
    stop: 'Stop',
    show: 'Show',
    hide: 'Hide',
    copy: 'Copy',
    regenerate: 'Regenerate',
    retry: 'Retry',
    copyTooltip: 'Copy post and comments as Markdown',
    regenerateTooltip: 'Regenerate summary',
    regenerateDirtyTooltip: 'Options changed — click to regenerate',
    extractFailed: 'Failed to extract Reddit post',
    copyFailed: 'Failed to copy to clipboard',
    postExtractFailed: 'Could not extract this Reddit post.',
    connectionLost: 'Connection to background service lost.',
    extractingPost: 'Extracting post…',
    postExtracted: 'Post extracted',
    postExtractedWithComments: (n) => `Post extracted (${n} comments)`,
    readingLink: (domain) => `Reading ${domain}…`,
    linkExtractFailed: (domain) => `${domain} · could not extract`,
    loadingImage: 'Loading image…',
    loadingImages: (n) => `Loading ${n} images…`,
    imageReady: '1 image ready',
    imagesReady: (n) => `${n} images ready`,
    imagesUnavailable: 'Images unavailable',
    analyzingImagesAndPost: 'Analyzing images and post…',
    summarizing: 'Summarizing…',
    unexpectedError: 'Unexpected error while generating summary.',
    modelsButton: 'Models',
    setupTitle: 'Add an API key to start summarizing.',
    setupAction: 'Configure models',
    sources: 'Sources',
    comments: 'Comments',
    externalLinks: 'External links',
    images: 'Images',
    instructions: 'Instructions',
    reset: 'Reset',
    saved: 'Saved',
    configureApiKey: 'Configure API key',
    optionsSubtitle: 'Keys stay local in this browser.',
    primaryModel: 'Primary model',
    fallbackModel: 'Fallback model',
    provider: 'Provider',
    baseUrl: 'Base URL',
    apiKey: 'API key',
    model: 'Model',
    showKey: 'Show',
    hideKey: 'Hide',
    swapModels: 'Swap primary and fallback',
    saveModels: 'Save models',
    permissionDenied: 'Saved — network permission denied',
    saveFailed: 'Failed to save settings.',
    localPrivacyHint: 'Stored locally in browser.storage.local.',
    language: 'Language',
    verifying: 'Verifying…',
    verifyOk: 'Verified',
    verifyModelNotFound: 'Key OK — model not listed',
    verifyInvalidKey: 'Invalid API key',
    verifyUnsupported: 'Saved (endpoint has no /models)',
    verifyUnreachable: 'Saved (endpoint unreachable)',
    verifyPermissionDenied: 'Permission denied',
    verifyHttpError: (status) => `Saved (HTTP ${status})`,
    off: 'Off',
    customShort: 'Custom',
    enableSlot: (title) => `Enable ${title.toLowerCase()}`,
    tooltipTokens: (inStr, outStr) => `${inStr} in / ${outStr} out tokens`,
    invalidBaseUrl: (role) => `Invalid base URL for ${role} model.`,
    missingProviderApiKey: (providerLabel, role) =>
      `${providerLabel} API key is required for ${role} model.`,
    missingModelName: (role) =>
      role === 'primary'
        ? 'Primary model name is required.'
        : 'Fallback model name is required.',
  },
  fr: {
    defaultPrompt: 'En français naturel, clair, concis et factuel.',
    sectionHeadings: {
      post: '### Post',
      link: '### Lien',
      comments: '### Commentaires',
    },
    summarize: 'Résumer',
    stop: 'Arrêter',
    show: 'Afficher',
    hide: 'Masquer',
    copy: 'Copier',
    regenerate: 'Relancer',
    retry: 'Réessayer',
    copyTooltip: 'Copier le post et les commentaires en Markdown',
    regenerateTooltip: 'Relancer la synthèse',
    regenerateDirtyTooltip: 'Options modifiées — cliquer pour relancer',
    extractFailed: 'Échec de l’extraction du post Reddit',
    copyFailed: 'Échec de la copie dans le presse-papiers',
    postExtractFailed: 'Impossible d’extraire ce post Reddit.',
    connectionLost: 'Connexion interrompue avec le service d’arrière-plan.',
    extractingPost: 'Extraction du post…',
    postExtracted: 'Post extrait',
    postExtractedWithComments: (n) => `Post extrait (${n} commentaires)`,
    readingLink: (domain) => `Lecture de ${domain}…`,
    linkExtractFailed: (domain) => `${domain} · extraction impossible`,
    loadingImage: 'Chargement de l’image…',
    loadingImages: (n) => `Chargement de ${n} images…`,
    imageReady: '1 image prête',
    imagesReady: (n) => `${n} images prêtes`,
    imagesUnavailable: 'Images inaccessibles',
    analyzingImagesAndPost: 'Analyse des images et du post…',
    summarizing: 'Synthèse en cours…',
    unexpectedError: 'Erreur inattendue lors de la génération du résumé.',
    modelsButton: 'Modèles',
    setupTitle: 'Ajoute une clé API pour commencer.',
    setupAction: 'Configurer les modèles',
    sources: 'Sources',
    comments: 'Commentaires',
    externalLinks: 'Liens externes',
    images: 'Images',
    instructions: 'Consigne',
    reset: 'Réinitialiser',
    saved: 'Enregistré',
    configureApiKey: 'Configurer une clé API',
    optionsSubtitle: 'Les clés restent locales dans ce navigateur.',
    primaryModel: 'Modèle principal',
    fallbackModel: 'Modèle de secours',
    provider: 'Fournisseur',
    baseUrl: 'URL de base',
    apiKey: 'Clé API',
    model: 'Modèle',
    showKey: 'Voir',
    hideKey: 'Masquer',
    swapModels: 'Inverser principal et secours',
    saveModels: 'Enregistrer',
    permissionDenied: 'Enregistré — permission réseau refusée',
    saveFailed: 'Échec de l’enregistrement.',
    localPrivacyHint: 'Stocké localement dans browser.storage.local.',
    language: 'Langue',
    verifying: 'Vérification…',
    verifyOk: 'Vérifié',
    verifyModelNotFound: 'Clé OK — modèle introuvable',
    verifyInvalidKey: 'Clé API invalide',
    verifyUnsupported: 'Enregistré (/models non supporté)',
    verifyUnreachable: 'Enregistré (serveur injoignable)',
    verifyPermissionDenied: 'Permission refusée',
    verifyHttpError: (status) => `Enregistré (HTTP ${status})`,
    off: 'Désactivé',
    customShort: 'Custom',
    enableSlot: (title) => `Activer ${title.toLowerCase()}`,
    tooltipTokens: (inStr, outStr) => `${inStr} entrée / ${outStr} sortie tokens`,
    invalidBaseUrl: (role) =>
      `URL de base invalide pour le modèle ${role === 'primary' ? 'principal' : 'de secours'}.`,
    missingProviderApiKey: (providerLabel, role) =>
      `Clé API ${providerLabel} requise pour le modèle ${role === 'primary' ? 'principal' : 'de secours'}.`,
    missingModelName: (role) =>
      role === 'primary'
        ? 'Nom du modèle principal requis.'
        : 'Nom du modèle de secours requis.',
  },
  es: {
    defaultPrompt: 'En español natural, claro, conciso y factual.',
    sectionHeadings: {
      post: '### Publicación',
      link: '### Enlace',
      comments: '### Comentarios',
    },
    summarize: 'Resumir',
    stop: 'Detener',
    show: 'Mostrar',
    hide: 'Ocultar',
    copy: 'Copiar',
    regenerate: 'Regenerar',
    retry: 'Reintentar',
    copyTooltip: 'Copiar publicación y comentarios en Markdown',
    regenerateTooltip: 'Regenerar resumen',
    regenerateDirtyTooltip: 'Opciones cambiadas — haz clic para regenerar',
    extractFailed: 'Error al extraer la publicación de Reddit',
    copyFailed: 'Error al copiar al portapapeles',
    postExtractFailed: 'No se pudo extraer esta publicación de Reddit.',
    connectionLost: 'Se perdió la conexión con el servicio en segundo plano.',
    extractingPost: 'Extrayendo publicación…',
    postExtracted: 'Publicación extraída',
    postExtractedWithComments: (n) => `Publicación extraída (${n} comentarios)`,
    readingLink: (domain) => `Leyendo ${domain}…`,
    linkExtractFailed: (domain) => `${domain} · no se pudo extraer`,
    loadingImage: 'Cargando imagen…',
    loadingImages: (n) => `Cargando ${n} imágenes…`,
    imageReady: '1 imagen lista',
    imagesReady: (n) => `${n} imágenes listas`,
    imagesUnavailable: 'Imágenes no disponibles',
    analyzingImagesAndPost: 'Analizando imágenes y publicación…',
    summarizing: 'Resumiendo…',
    unexpectedError: 'Error inesperado al generar el resumen.',
    modelsButton: 'Modelos',
    setupTitle: 'Añade una clave API para empezar.',
    setupAction: 'Configurar modelos',
    sources: 'Fuentes',
    comments: 'Comentarios',
    externalLinks: 'Enlaces externos',
    images: 'Imágenes',
    instructions: 'Instrucciones',
    reset: 'Restablecer',
    saved: 'Guardado',
    configureApiKey: 'Configurar clave API',
    optionsSubtitle: 'Las claves permanecen locales en este navegador.',
    primaryModel: 'Modelo principal',
    fallbackModel: 'Modelo de respaldo',
    provider: 'Proveedor',
    baseUrl: 'URL base',
    apiKey: 'Clave API',
    model: 'Modelo',
    showKey: 'Ver',
    hideKey: 'Ocultar',
    swapModels: 'Intercambiar principal y respaldo',
    saveModels: 'Guardar modelos',
    permissionDenied: 'Guardado — permiso de red denegado',
    saveFailed: 'Error al guardar la configuración.',
    localPrivacyHint: 'Almacenado localmente en browser.storage.local.',
    language: 'Idioma',
    verifying: 'Verificando…',
    verifyOk: 'Verificado',
    verifyModelNotFound: 'Clave OK — modelo no encontrado',
    verifyInvalidKey: 'Clave API no válida',
    verifyUnsupported: 'Guardado (sin /models)',
    verifyUnreachable: 'Guardado (servidor inaccesible)',
    verifyPermissionDenied: 'Permiso denegado',
    verifyHttpError: (status) => `Guardado (HTTP ${status})`,
    off: 'Desactivado',
    customShort: 'Custom',
    enableSlot: (title) => `Activar ${title.toLowerCase()}`,
    tooltipTokens: (inStr, outStr) => `${inStr} entrada / ${outStr} salida tokens`,
    invalidBaseUrl: (role) =>
      `URL base no válida para el modelo ${role === 'primary' ? 'principal' : 'de respaldo'}.`,
    missingProviderApiKey: (providerLabel, role) =>
      `Se requiere la clave API de ${providerLabel} para el modelo ${role === 'primary' ? 'principal' : 'de respaldo'}.`,
    missingModelName: (role) =>
      role === 'primary'
        ? 'Se requiere el nombre del modelo principal.'
        : 'Se requiere el nombre del modelo de respaldo.',
  },
  de: {
    defaultPrompt: 'Auf natürlichem, klarem, prägnantem und sachlichem Deutsch.',
    sectionHeadings: {
      post: '### Beitrag',
      link: '### Link',
      comments: '### Kommentare',
    },
    summarize: 'Zusammenfassen',
    stop: 'Stopp',
    show: 'Anzeigen',
    hide: 'Ausblenden',
    copy: 'Kopieren',
    regenerate: 'Neu generieren',
    retry: 'Erneut versuchen',
    copyTooltip: 'Beitrag und Kommentare als Markdown kopieren',
    regenerateTooltip: 'Zusammenfassung neu generieren',
    regenerateDirtyTooltip: 'Optionen geändert — zum Neu-Generieren klicken',
    extractFailed: 'Reddit-Beitrag konnte nicht extrahiert werden',
    copyFailed: 'Kopieren in die Zwischenablage fehlgeschlagen',
    postExtractFailed: 'Dieser Reddit-Beitrag konnte nicht extrahiert werden.',
    connectionLost: 'Verbindung zum Hintergrunddienst unterbrochen.',
    extractingPost: 'Beitrag wird extrahiert…',
    postExtracted: 'Beitrag extrahiert',
    postExtractedWithComments: (n) => `Beitrag extrahiert (${n} Kommentare)`,
    readingLink: (domain) => `Lese ${domain}…`,
    linkExtractFailed: (domain) => `${domain} · Extraktion fehlgeschlagen`,
    loadingImage: 'Bild wird geladen…',
    loadingImages: (n) => `${n} Bilder werden geladen…`,
    imageReady: '1 Bild bereit',
    imagesReady: (n) => `${n} Bilder bereit`,
    imagesUnavailable: 'Bilder nicht verfügbar',
    analyzingImagesAndPost: 'Analysiere Bilder und Beitrag…',
    summarizing: 'Fasse zusammen…',
    unexpectedError: 'Unerwarteter Fehler beim Erstellen der Zusammenfassung.',
    modelsButton: 'Modelle',
    setupTitle: 'API-Schlüssel hinzufügen, um zu starten.',
    setupAction: 'Modelle konfigurieren',
    sources: 'Quellen',
    comments: 'Kommentare',
    externalLinks: 'Externe Links',
    images: 'Bilder',
    instructions: 'Anweisungen',
    reset: 'Zurücksetzen',
    saved: 'Gespeichert',
    configureApiKey: 'API-Schlüssel einrichten',
    optionsSubtitle: 'Schlüssel bleiben lokal in diesem Browser.',
    primaryModel: 'Primäres Modell',
    fallbackModel: 'Fallback-Modell',
    provider: 'Anbieter',
    baseUrl: 'Basis-URL',
    apiKey: 'API-Schlüssel',
    model: 'Modell',
    showKey: 'Zeigen',
    hideKey: 'Verbergen',
    swapModels: 'Primär und Fallback tauschen',
    saveModels: 'Modelle speichern',
    permissionDenied: 'Gespeichert — Netzwerkberechtigung verweigert',
    saveFailed: 'Einstellungen konnten nicht gespeichert werden.',
    localPrivacyHint: 'Lokal gespeichert in browser.storage.local.',
    language: 'Sprache',
    verifying: 'Wird geprüft…',
    verifyOk: 'Verifiziert',
    verifyModelNotFound: 'Schlüssel OK — Modell nicht gefunden',
    verifyInvalidKey: 'Ungültiger API-Schlüssel',
    verifyUnsupported: 'Gespeichert (ohne /models)',
    verifyUnreachable: 'Gespeichert (Server nicht erreichbar)',
    verifyPermissionDenied: 'Berechtigung verweigert',
    verifyHttpError: (status) => `Gespeichert (HTTP ${status})`,
    off: 'Aus',
    customShort: 'Custom',
    enableSlot: (title) => `${title} aktivieren`,
    tooltipTokens: (inStr, outStr) => `${inStr} Eingabe / ${outStr} Ausgabe Token`,
    invalidBaseUrl: (role) =>
      `Ungültige Basis-URL für ${role === 'primary' ? 'primäres' : 'Fallback-'} Modell.`,
    missingProviderApiKey: (providerLabel, role) =>
      `${providerLabel}-API-Schlüssel für ${role === 'primary' ? 'primäres' : 'Fallback-'} Modell erforderlich.`,
    missingModelName: (role) =>
      role === 'primary'
        ? 'Name des primären Modells erforderlich.'
        : 'Name des Fallback-Modells erforderlich.',
  },
};

function parseLocaleCandidate(raw: string | null | undefined): UiLocale | null {
  if (!raw) {
    return null;
  }
  const base = raw.trim().toLowerCase().split(/[-_]/)[0];
  if (base && SUPPORTED_LOCALES.has(base)) {
    return base as UiLocale;
  }
  return null;
}

export function resolveLocale(
  pageLang?: string | null,
  browserLang?: string | null
): UiLocale {
  return (
    parseLocaleCandidate(pageLang) ??
    parseLocaleCandidate(browserLang) ??
    'en'
  );
}

export function detectBrowserLocale(): UiLocale {
  const uiLang =
    typeof browser !== 'undefined' && typeof browser.i18n?.getUILanguage === 'function'
      ? browser.i18n.getUILanguage()
      : undefined;
  const fromUi = parseLocaleCandidate(uiLang);
  if (fromUi) {
    return fromUi;
  }
  if (typeof navigator !== 'undefined') {
    if (Array.isArray(navigator.languages)) {
      for (const candidate of navigator.languages) {
        const parsed = parseLocaleCandidate(candidate);
        if (parsed) {
          return parsed;
        }
      }
    }
    const fromNav = parseLocaleCandidate(navigator.language);
    if (fromNav) {
      return fromNav;
    }
  }
  return 'en';
}

export function resolveUiLocale(
  uiLanguage?: UiLanguageSetting | null
): UiLocale {
  if (uiLanguage && uiLanguage !== 'auto' && SUPPORTED_LOCALES.has(uiLanguage)) {
    return uiLanguage;
  }
  return detectBrowserLocale();
}

export function isKnownDefaultPrompt(prompt: string): boolean {
  const trimmed = prompt.trim();
  if (!trimmed) {
    return true;
  }
  return (Object.keys(MESSAGES) as UiLocale[]).some(
    (locale) => MESSAGES[locale].defaultPrompt === trimmed
  );
}

export function cleanModelDisplayName(model: string): string {
  return model.trim().replace(/^[^/]+\//, '').replace(/-latest$/, '');
}

export function getMessages(locale: UiLocale): UiMessages {
  return MESSAGES[locale];
}

export function getDefaultCustomPrompt(
  locale: UiLocale = detectBrowserLocale()
): string {
  return MESSAGES[locale].defaultPrompt;
}

export function formatSlotBadgeText(
  provider: LlmProviderPreset,
  providerLabel: string,
  model: string,
  messages: UiMessages
): string {
  const shortProvider = provider === 'gemini' ? providerLabel : messages.customShort;
  return `${shortProvider} · ${model}`;
}
