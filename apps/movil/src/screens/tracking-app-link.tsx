import { useEffect, useState } from "react";
import { Linking, Modal, SafeAreaView, ScrollView, StyleSheet } from "react-native";
import { makeTrackingLinkReceiver } from "../config/tracking-app-link";
import { useDesign } from "../ui/design";
import { NativeHeader } from "../ui/native-header";
import { PublicCustomerScreen } from "./public-customer";

export function TrackingAppLinkListener({
  apiOrigin,
  webOrigin,
}: {
  apiOrigin: string;
  webOrigin: string | null;
}) {
  const { palette } = useDesign();
  const [link, setLink] = useState<{ token: string; navigation: number } | null>(null);
  useEffect(() => {
    let active = true;
    const receiver = makeTrackingLinkReceiver(webOrigin, (token) => {
      if (active) setLink((previous) => ({ token, navigation: (previous?.navigation ?? 0) + 1 }));
    });
    const subscription = Linking.addEventListener("url", (event) => {
      receiver.incoming(event.url);
    });
    void Linking.getInitialURL()
      .then((url) => {
        receiver.initial(url);
      })
      .catch(() => undefined);
    return () => {
      active = false;
      subscription.remove();
    };
  }, [webOrigin]);

  // Keep restaurant/courier screens mounted; closing a public link does not log them out.
  return link ? (
    <Modal
      visible
      onRequestClose={() => {
        setLink(null);
      }}
      animationType="slide"
    >
      <SafeAreaView style={[styles.root, { backgroundColor: palette.background }]}>
        <NativeHeader />
        <ScrollView contentContainerStyle={styles.content}>
          <PublicCustomerScreen
            key={link.navigation}
            apiOrigin={apiOrigin}
            webOrigin={webOrigin}
            initialScreen="tracking"
            initialTracking={link.token}
            onBack={() => {
              setLink(null);
            }}
          />
        </ScrollView>
      </SafeAreaView>
    </Modal>
  ) : null;
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  content: { width: "100%", maxWidth: 560, padding: 12, paddingBottom: 24, alignSelf: "center" },
});
