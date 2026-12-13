/*
 * The fonts a design can pick (src/overlays/designs.ts FONTS). All are declared here; the browser downloads only the
 * ones the active design uses. Bundled with StreamCamels, so the overlays never load fonts from the internet.
 */
import "@fontsource/inter/500.css";
import "@fontsource/inter/600.css";
import "@fontsource/inter/700.css";
import "@fontsource/space-grotesk/500.css";
import "@fontsource/space-grotesk/700.css";
import "@fontsource/jetbrains-mono/500.css";
import "@fontsource/jetbrains-mono/600.css";
import "@fontsource/montserrat/500.css";
import "@fontsource/montserrat/600.css";
import "@fontsource/montserrat/700.css";
import "@fontsource/poppins/500.css";
import "@fontsource/poppins/600.css";
import "@fontsource/poppins/700.css";
import "@fontsource/rubik/500.css";
import "@fontsource/rubik/600.css";
import "@fontsource/rubik/700.css";
import "@fontsource/bebas-neue/400.css";
import "@fontsource/barlow/500.css";
import "@fontsource/barlow/600.css";
import "@fontsource/barlow/700.css";
import "@fontsource/barlow-semi-condensed/700.css";
import "@fontsource/barlow-semi-condensed/800.css";

/** The CSS font stack for each font id. */
export const FONT_STACKS: Record<string, string> = {
  inter: 'Inter, "Segoe UI", sans-serif',
  "space-grotesk": '"Space Grotesk", Inter, sans-serif',
  "jetbrains-mono": '"JetBrains Mono", monospace',
  montserrat: "Montserrat, Inter, sans-serif",
  poppins: "Poppins, Inter, sans-serif",
  rubik: "Rubik, Inter, sans-serif",
  "bebas-neue": '"Bebas Neue", Inter, sans-serif',
  barlow: 'Barlow, Inter, sans-serif',
  "barlow-semi-condensed": '"Barlow Semi Condensed", Barlow, Inter, sans-serif',
};
