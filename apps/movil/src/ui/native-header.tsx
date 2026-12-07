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
        {home ? <Text style={styles.city}>{BRAND_IDENTITY.city.toUpperCase()}</Text> : null}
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
        <Pressable
          accessibilityRole="switch"
          accessibilityLabel="Tema oscuro"
          accessibilityState={{ checked: dark }}
          onPress={toggle}
          style={styles.theme}
        >
          <Text style={styles.themeText}>{dark ? "Tema claro" : "Tema oscuro"}</Text>
        </Pressable>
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
  hero: { backgroundColor: BRAND_COLORS.indigoDeep, borderBottomWidth: 0, paddingBottom: 31 },
  headerInner: {
    alignItems: "center",
    gap: 5,
    width: "100%",
    maxWidth: 560,
    alignSelf: "center",
    paddingHorizontal: 16,
    paddingTop: 12,
  },
  city: {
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
  theme: { minHeight: 44, minWidth: 90, alignItems: "center", justifyContent: "center", zIndex: 1 },
  themeText: {
    color: BRAND_COLORS.turquoise,
    textDecorationLine: "underline",
    textAlign: "center",
    fontSize: 12,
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
