/** Fotografías locales (public/demo/photos). Con licencia libre: ver CREDITS.md. Ninguna se carga desde internet. */
export const PHOTOS = {
  padel: { src: "/demo/photos/padel.webp", sm: "/demo/photos/padel-sm.webp", alt: "Canchas de pádel techadas con cristal y césped sintético azul", credit: "Samson Ssemakadde · CC0", w: 1600, h: 1060 },
  futAbierta: { src: "/demo/photos/fut-abierta.webp", sm: "/demo/photos/fut-abierta-sm.webp", alt: "Cancha de fútbol de césped sintético con torres de iluminación", credit: "DaysBrief205 · CC BY-SA 4.0 (recortada y optimizada)", w: 1600, h: 922 },
  futTechada: { src: "/demo/photos/fut-techada.webp", sm: "/demo/photos/fut-techada-sm.webp", alt: "Cancha de fútbol techada de césped sintético", credit: "Yoh-Plus · CC BY 4.0 (optimizada)", w: 1600, h: 1200 },
} as const;
export const photoForSport = (sport: string) => (sport === "PADEL" ? PHOTOS.padel : sport === "FOOTBALL_5" ? PHOTOS.futTechada : PHOTOS.futAbierta);
