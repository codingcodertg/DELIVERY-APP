/**
 * El perfil (profiles.id) del dueño. Se puede cambiar con NEXT_PUBLIC_OWNER_PROFILE_ID sin tocar el código;
 * sin la variable vale el de siempre, así que el comportamiento no cambia.
 */
const DUENO_POR_DEFECTO = "acf43ad5-a937-419b-980c-ef57d45b67c6";
export const DUENO_PROFILE_ID: string = process.env.NEXT_PUBLIC_OWNER_PROFILE_ID?.trim() || DUENO_POR_DEFECTO;
