import { BRAND_COLORS } from "@domigoo/brand";

export type DesignPalette = Readonly<{
  background: string;
  surface: string;
  text: string;
  muted: string;
  border: string;
  borderStrong: string;
  primary: string;
  onPrimary: string;
  accentBackground: string;
  accentText: string;
  successBg: string;
  successText: string;
  errorBg: string;
  errorText: string;
}>;

export const lightPalette: DesignPalette = {
  background: BRAND_COLORS.white,
  surface: BRAND_COLORS.surface,
  text: BRAND_COLORS.textPrimary,
  muted: BRAND_COLORS.textMuted,
  border: BRAND_COLORS.border,
  borderStrong: BRAND_COLORS.borderStrong,
  primary: BRAND_COLORS.indigo,
  onPrimary: BRAND_COLORS.white,
  accentBackground: "#E9F8F7",
  accentText: BRAND_COLORS.turquoiseText,
  successBg: BRAND_COLORS.successBg,
  successText: BRAND_COLORS.successText,
  errorBg: BRAND_COLORS.errorBg,
  errorText: BRAND_COLORS.errorText,
};

// The checked-in public web only defines light surfaces; derive the dark variant from the official
// indigo, turquoise, silver, and accessible semantic colors rather than inventing another brand.
export const darkPalette: DesignPalette = {
  background: BRAND_COLORS.indigoDeep,
  surface: BRAND_COLORS.indigo,
  text: BRAND_COLORS.white,
  muted: BRAND_COLORS.silver,
  border: BRAND_COLORS.indigoSoft,
  borderStrong: "#817A9A",
  primary: BRAND_COLORS.turquoise,
  onPrimary: BRAND_COLORS.indigoDeep,
  accentBackground: BRAND_COLORS.indigoSoft,
  accentText: BRAND_COLORS.turquoiseBright,
  successBg: "#12392F",
  successText: "#A7F3D0",
  errorBg: "#462538",
  errorText: "#FECACA",
};

export const homeLayout = (width: number, fontScale: number) => {
  const compact = width <= 375;
  const stack = width < 320 || fontScale >= 1.35;
  const maxWidth = Math.min(width, 560);
  // R10: proporciones de la portada aprobada, escaladas sobre un ancho de referencia de 440 dp.
  const referenceWidth = Math.min(width, 440);
  const scaled = (ratio: number) => Math.round(referenceWidth * ratio * 10) / 10;
  const padding = width <= 440 ? scaled(0.027) : 16;
  const gap = scaled(0.034);
  return {
    compact,
    stack,
    maxWidth,
    padding,
    gap,
    logoWidth: Math.min(340, scaled(0.78)),
    headingSize: scaled(0.048),
    cardWidth: (maxWidth - 2 * padding - (stack ? 0 : 2 * gap)) / (stack ? 1 : 3),
    cardHeight: stack ? 116 : scaled(0.344),
    iconSize: scaled(0.119),
    iconRadius: scaled(0.035),
    labelSize: scaled(0.04),
  };
};
