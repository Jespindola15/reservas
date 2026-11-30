import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Estado compartido de UNA corrida E2E (secreto TOTP del superadministrador de pruebas y última
 * ventana usada). Vive fuera del repositorio y global-setup lo borra al empezar cada corrida.
 */
export const SA_STATE_FILE = join(tmpdir(), "turnup-e2e-superadmin.json");
