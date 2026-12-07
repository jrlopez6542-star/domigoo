import { BRAND_COLORS, BRAND_IDENTITY, BRAND_RADII } from "@domigoo/brand";
import { Image, Pressable, StyleSheet, View, useWindowDimensions } from "react-native";
import { Text, useDesign } from "./design";
import { homeLayout } from "./layout";

import logo from "../../assets/ui/brand-lockup.png";
import courierIcon from "../../assets/ui/courier.png";
import foodIcon from "../../assets/ui/food.png";
import trackingIcon from "../../assets/ui/tracking.png";
import waveDark from "../../assets/ui/waves-dark.png";
import waveLight from "../../assets/ui/waves-light.png";

const icon = {
  food: foodIcon,
  tracking: trackingIcon,
  courier: courierIcon,
};

export function NativeHeader({ home = false }: { home?: boolean }) {
  const { width, fontScale } = useWindowDimensions();
  const { dark, toggle } = useDesign();
  const sizing = homeLayout(width, fontScale);
  const logoWidth = home ? sizing.logoWidth : Math.min(sizing.logoWidth, 215);
  return (
    <View style={[styles.header, home && styles.hero]}>
      <View style={styles.headerInner}>
        <View style={styles.headerControls}>
          {home ? <Text style={styles.city}>{BRAND_IDENTITY.city.toUpperCase()}</Text> : null}
          <Pressable
            accessibilityRole="switch"
            accessibilityLabel={dark ? "Tema claro" : "Tema oscuro"}
            accessibilityState={{ checked: dark }}
            hitSlop={4}
            onPress={toggle}
            style={({ pressed }) => [styles.theme, pressed && styles.themePressed]}
          >
            <ThemeGlyph sun={dark} />
          </Pressable>
        </View>
        <Image
          accessibilityRole="image"
          accessibilityLabel={`${BRAND_IDENTITY.name}. ${BRAND_IDENTITY.slogan}`}
          source={logo}
          resizeMode="contain"
          style={{ width: logoWidth, height: (logoWidth * 190) / 640 }}
        />
        {home ? (
          <Text
            accessibilityRole="header"
            numberOfLines={sizing.stack || fontScale > 1.15 ? undefined : 1}
            adjustsFontSizeToFit={!sizing.stack && fontScale <= 1.15}
            minimumFontScale={0.9}
            style={[styles.heading, { fontSize: sizing.headingSize }]}
          >
            Domicilios locales en un solo lugar
          </Text>
        ) : null}
      </View>
      {home ? (
        <Image
          accessible={false}
          importantForAccessibility="no"
          source={dark ? waveDark : waveLight}
          resizeMode="stretch"
          style={styles.wave}
        />
      ) : null}
    </View>
  );
}

const sunAngles = [0, 45, 90, 135, 180, 225, 270, 315] as const;

function ThemeGlyph({ sun }: { sun: boolean }) {
  return (
    <View
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      style={styles.themeGlyph}
    >
      {sun ? (
        <>
          <View style={styles.sunCore} />
          {sunAngles.map((angle) => (
            <View
              key={angle}
              style={[styles.sunRayArm, { transform: [{ rotate: `${String(angle)}deg` }] }]}
            >
              <View style={styles.sunRay} />
            </View>
          ))}
        </>
      ) : (
        <View style={styles.moonDisk}>
          <View style={styles.moonCutout} />
        </View>
      )}
    </View>
  );
}

export function HomeGlyph({ name }: { name: keyof typeof icon }) {
  const { width, fontScale } = useWindowDimensions();
  const { iconSize, iconRadius } = homeLayout(width, fontScale);
  return (
    <View
      importantForAccessibility="no-hide-descendants"
      style={[styles.icon, { width: iconSize, height: iconSize, borderRadius: iconRadius }]}
    >
      <Image source={icon[name]} style={styles.iconImage} />
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    backgroundColor: BRAND_COLORS.indigo,
    borderBottomWidth: 2,
    borderBottomColor: BRAND_COLORS.turquoise,
  },
  hero: { backgroundColor: BRAND_COLORS.indigoDeep, borderBottomWidth: 0, paddingBottom: 38 },
  headerInner: {
    alignItems: "center",
    gap: 5,
    width: "100%",
    maxWidth: 560,
    alignSelf: "center",
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 8,
  },
  headerControls: {
    width: "100%",
    minHeight: 44,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 50,
  },
  city: {
    flexShrink: 1,
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderWidth: 1,
    borderRadius: BRAND_RADII.pill,
    borderColor: "#79D5D066",
    backgroundColor: "#79D5D024",
    color: BRAND_COLORS.turquoise,
    textAlign: "center",
    fontWeight: "700",
    fontSize: 12,
    letterSpacing: 0.65,
  },
  heading: {
    color: BRAND_COLORS.white,
    fontFamily: "DomigooMontserratBold",
    textAlign: "center",
  },
  theme: {
    position: "absolute",
    right: 0,
    top: 0,
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: BRAND_COLORS.indigoSoft,
    borderWidth: 1,
    borderColor: "#79D5D080",
  },
  themePressed: { opacity: 0.75 },
  themeGlyph: { width: 24, height: 24, alignItems: "center", justifyContent: "center" },
  sunCore: {
    width: 9,
    height: 9,
    borderRadius: 5,
    borderColor: BRAND_COLORS.turquoise,
    borderWidth: 1.7,
  },
  sunRayArm: { position: "absolute", width: 24, height: 24, alignItems: "center" },
  sunRay: { width: 1.6, height: 4, borderRadius: 1, backgroundColor: BRAND_COLORS.turquoise },
  moonDisk: { width: 17, height: 17, borderRadius: 9, backgroundColor: BRAND_COLORS.turquoise },
  moonCutout: {
    position: "absolute",
    width: 15,
    height: 15,
    borderRadius: 8,
    top: -3,
    right: -4,
    backgroundColor: BRAND_COLORS.indigoSoft,
  },
  wave: { position: "absolute", bottom: 0, width: "100%", height: 41 },
  icon: {
    backgroundColor: BRAND_COLORS.indigo,
    borderWidth: 1,
    borderColor: "#79D5D073",
    alignItems: "center",
    justifyContent: "center",
  },
  iconImage: { width: 24, height: 24 },
});
