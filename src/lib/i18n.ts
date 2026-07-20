import type { Language, UnitState } from "./types";

export type Dict = Record<string, string>;

const en: Dict = {
  scanner_title: "Scanner",
  point_camera: "Point the camera at a QR code",
  start_camera: "Start camera",
  stop_camera: "Stop camera",
  camera_error: "Camera not available. Type or scan the code below.",
  enter_code: "Or type / hardware-scan the code",
  submit: "Submit",
  trash_mode: "Trash mode",
  trash_mode_on: "TRASH MODE — scans will trash units",
  select_reason: "Select a trash reason first",
  reason: "Reason",
  logout: "Log out",
  scanning_as: "Scanning as",
  station: "Station",
  recent_scans: "Recent scans",
  ok_moved: "moved to",
  state_LABELED: "LABELED (not in inventory yet)",
  state_UNTESTED: "UNTESTED",
  state_REPAIRED: "REPAIRED — ready to be cleaned",
  state_CLEANED: "CLEANED — ready to be fulfilled",
  state_TRASH: "TRASH",
  state_FULFILLED: "FULFILLED",
  state_BUYER: "SOLD TO BUYER",
  r_UNKNOWN_CODE: "Unknown code. This sticker is not in the system.",
  r_NOT_ADDED: "This unit has not been added to Untested Inventory yet. Tell an admin.",
  r_ALREADY_PAST: "This item is already {state}. Move it to the {section} section.",
  r_NEEDS_TESTING: "This model must be TESTED first. Send it to repair.",
  r_NOT_READY: "This item is {state}. It is not ready for your station yet.",
  r_WRONG_TRACK: "Wrong track: this unit belongs to the {track} flow.",
  r_TRASH_REASON_REQUIRED: "Pick a trash reason before scanning.",
  r_TRASH_NOT_ALLOWED: "Only repair / returns staff can trash units, and only before cleaning.",
  r_NO_STATION: "Your account has no station assigned. Tell an admin.",
  section_UNTESTED: "untested",
  section_REPAIRED: "repair-done",
  section_CLEANED: "clean",
  section_TRASH: "trash",
  section_FULFILLED: "shipped",
  section_BUYER: "buyer",
};

const es: Dict = {
  scanner_title: "Escáner",
  point_camera: "Apunta la cámara al código QR",
  start_camera: "Iniciar cámara",
  stop_camera: "Detener cámara",
  camera_error: "Cámara no disponible. Escribe o escanea el código abajo.",
  enter_code: "O escribe / escanea el código",
  submit: "Enviar",
  trash_mode: "Modo basura",
  trash_mode_on: "MODO BASURA — los escaneos tirarán unidades",
  select_reason: "Primero selecciona una razón",
  reason: "Razón",
  logout: "Cerrar sesión",
  scanning_as: "Escaneando como",
  station: "Estación",
  recent_scans: "Escaneos recientes",
  ok_moved: "movido a",
  state_LABELED: "ETIQUETADO (aún no está en inventario)",
  state_UNTESTED: "SIN PROBAR",
  state_REPAIRED: "REPARADO — listo para limpiar",
  state_CLEANED: "LIMPIO — listo para empacar",
  state_TRASH: "BASURA",
  state_FULFILLED: "ENVIADO",
  state_BUYER: "VENDIDO A COMPRADOR",
  r_UNKNOWN_CODE: "Código desconocido. Esta etiqueta no está en el sistema.",
  r_NOT_ADDED: "Esta unidad aún no fue agregada al inventario. Avisa a un administrador.",
  r_ALREADY_PAST: "Este artículo ya está {state}. Muévelo a la sección de {section}.",
  r_NEEDS_TESTING: "Este modelo debe PROBARSE primero. Envíalo a reparación.",
  r_NOT_READY: "Este artículo está {state}. Aún no está listo para tu estación.",
  r_WRONG_TRACK: "Vía equivocada: esta unidad pertenece al flujo de {track}.",
  r_TRASH_REASON_REQUIRED: "Selecciona una razón antes de escanear.",
  r_TRASH_NOT_ALLOWED: "Solo reparación / devoluciones pueden tirar unidades, y solo antes de limpiar.",
  r_NO_STATION: "Tu cuenta no tiene estación asignada. Avisa a un administrador.",
  section_UNTESTED: "sin probar",
  section_REPAIRED: "reparados",
  section_CLEANED: "limpios",
  section_TRASH: "basura",
  section_FULFILLED: "enviados",
  section_BUYER: "comprador",
};

const dicts: Record<Language, Dict> = { en, es };

export function getDict(lang: Language): Dict {
  return dicts[lang] ?? en;
}

export function stateLabel(dict: Dict, state: UnitState | string): string {
  return dict[`state_${state}`] ?? state;
}
