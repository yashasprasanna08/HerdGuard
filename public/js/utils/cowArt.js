/** Crisp SVG cattle breed portraits used when an animal does not have an uploaded photo. */

const BREED_PALETTES = {
  Holstein: { coat: "#F9F8F4", spots: "#1D2421", muzzle: "#E8B9B3", earTag: "#E6B450" },
  Jersey: { coat: "#C5935A", spots: "#8F6034", muzzle: "#3E312B", earTag: "#E6B450" },
  Angus: { coat: "#2A2E2C", spots: "#1A1D1B", muzzle: "#1C1F1D", earTag: "#E6B450" },
  Hereford: { coat: "#9A4326", spots: "#F7F3EA", muzzle: "#E8BDB0", earTag: "#E6B450" },
  Simmental: { coat: "#C6833E", spots: "#F6F1E6", muzzle: "#E5BAAC", earTag: "#E6B450" },
  "Brown Swiss": { coat: "#8D7B68", spots: "#6B5B4A", muzzle: "#49403A", earTag: "#E6B450" },
};

export function renderAnimalAvatar(animal) {
  if (animal.photoData && animal.photoData.startsWith("data:image/")) {
    return `<img src="${animal.photoData}" alt="${animal.name} (${animal.earTag})" />`;
  }
  const p = BREED_PALETTES[animal.breed] || BREED_PALETTES.Holstein;
  const whiteFace = animal.breed === "Hereford" || animal.breed === "Simmental";
  const faceFill = whiteFace ? "#F8F5EE" : p.coat;
  return `
    <svg viewBox="0 0 80 80" role="img" aria-label="${animal.breed} illustration">
      <rect width="80" height="80" fill="#E8EFE7"/>
      <ellipse cx="40" cy="70" rx="28" ry="15" fill="${p.coat}" stroke="#233729" stroke-width="1.5"/>
      <path d="M16 25 C8 22, 7 32, 16 35 Z" fill="${p.coat}" stroke="#233729" stroke-width="1.5"/>
      <path d="M64 25 C72 22, 73 32, 64 35 Z" fill="${p.coat}" stroke="#233729" stroke-width="1.5"/>
      <rect x="61" y="29" width="11" height="8" rx="2" fill="${p.earTag}" stroke="#59400F" stroke-width="1"/>
      <path d="M23 20 Q20 12 26 14" stroke="#D9CEB8" stroke-width="3.5" fill="none" stroke-linecap="round"/>
      <path d="M57 20 Q60 12 54 14" stroke="#D9CEB8" stroke-width="3.5" fill="none" stroke-linecap="round"/>
      <rect x="21" y="18" width="38" height="42" rx="16" fill="${faceFill}" stroke="#233729" stroke-width="1.6"/>
      ${!whiteFace ? `<path d="M22 25 C29 22, 33 34, 24 40 Z" fill="${p.spots}" opacity="0.88"/>` : ""}
      ${!whiteFace ? `<circle cx="51" cy="27" r="6" fill="${p.spots}" opacity="0.85"/>` : ""}
      <circle cx="31" cy="35" r="2.7" fill="#18201B"/>
      <circle cx="49" cy="35" r="2.7" fill="#18201B"/>
      <ellipse cx="40" cy="51" rx="15" ry="10" fill="${p.muzzle}" stroke="#233729" stroke-width="1.3"/>
      <circle cx="35" cy="50" r="2" fill="#3B2B28"/>
      <circle cx="45" cy="50" r="2" fill="#3B2B28"/>
    </svg>
  `;
}
