import { BRAND_COLORS, BRAND_RADII } from "@domigoo/brand";
import { Pressable, StyleSheet } from "react-native";
import { Text, useDesign } from "../ui/design";

export function Action({
  title,
  onPress,
  color,
  disabled = false,
}: {
  title: string;
  onPress: () => void;
  color?: string;
  disabled?: boolean;
}) {
  const { palette } = useDesign();
  const backgroundColor = color ?? palette.primary;
  const textColor = color
    ? color.toUpperCase() === BRAND_COLORS.turquoise
      ? BRAND_COLORS.indigoDeep
      : BRAND_COLORS.white
    : palette.onPrimary;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ disabled }}
      onPress={onPress}
      disabled={disabled}
      android_ripple={{ color: "#FFFFFF22" }}
      style={[styles.action, { backgroundColor }, disabled && styles.disabled]}
    >
      <Text style={[styles.label, { color: textColor }]}>{title}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  action: {
    minHeight: 48,
    flexShrink: 1,
    borderRadius: BRAND_RADII.sm,
    paddingHorizontal: 12,
    paddingVertical: 8,
    justifyContent: "center",
    alignItems: "center",
  },
  disabled: { opacity: 0.45 },
  label: { color: BRAND_COLORS.white, fontWeight: "700", textAlign: "center" },
});
