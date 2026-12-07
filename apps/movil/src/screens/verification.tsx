import { getInfoAsync, deleteAsync } from "expo-file-system";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";
import { useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { Text, TextInput, useDesign } from "../ui/design";
import type { DesignPalette } from "../ui/layout";
import {
  CourierApiError,
  MOBILE_LEGAL_DOCUMENT_PATHS,
  sanitizeMobileMessage,
  type CourierApiClient,
} from "../api/client";
import {
  canSubmitVerification,
  checkDocument,
  DOCUMENT_LABELS,
  isIsoDate,
  requiredDocuments,
  type DocumentType,
  type VehicleType,
} from "../state/verification";
import { Action } from "./action";

const OPTIONS: { type: VehicleType; label: string }[] = [
  { type: "MOTORCYCLE", label: "Moto" },
  { type: "BICYCLE", label: "Bicicleta" },
  { type: "ELECTRIC", label: "Eléctrico (bici o patineta)" },
];

function consentDenied(error: unknown): boolean {
  return (
    error instanceof CourierApiError &&
    error.status === 422 &&
    error.message.toLowerCase().includes("consentimiento de documentos")
  );
}

export function Verification({
  client,
  openWebPath,
  onUpdated,
  onSessionError,
}: {
  client: CourierApiClient;
  openWebPath: (path: string) => void;
  onUpdated: () => Promise<void>;
  onSessionError: (error: unknown) => boolean;
}) {
  const { palette } = useDesign();
  const styles = createStyles(palette);
  const [type, setType] = useState<VehicleType>("MOTORCYCLE");
  const [vehicle, setVehicle] = useState<VehicleType | null>(null);
  const [plate, setPlate] = useState("");
  const [soat, setSoat] = useState("");
  const [tech, setTech] = useState("");
  const [uploaded, setUploaded] = useState<Partial<Record<DocumentType, boolean>>>({});
  const [busy, setBusy] = useState("");
  const lock = useRef(false);
  const mounted = useRef(true);
  const [consent, setConsent] = useState<boolean | null>(null);
  const [message, setMessage] = useState("");
  const isMounted = () => mounted.current;
  const [result, setResult] = useState<"PENDING_HUMAN" | "NEEDS_CHANGES" | null>(null);
  const vehicleSaved = vehicle === type;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  async function run(label: string, task: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(label);
    setMessage("");
    try {
      await task();
    } catch (error) {
      if (consentDenied(error)) setConsent(false);
      if (!onSessionError(error)) {
        setMessage(
          sanitizeMobileMessage(
            error instanceof Error ? error.message : "",
            "No se pudo completar. Inténtalo de nuevo.",
          ),
        );
      }
    } finally {
      lock.current = false;
      setBusy("");
    }
  }

  function saveVehicle() {
    void run("Guardando vehículo…", async () => {
      if (type === "MOTORCYCLE" && (!plate.trim() || !isIsoDate(soat) || !isIsoDate(tech))) {
        throw new Error("Ingresa la placa y los dos vencimientos con formato AAAA-MM-DD.");
      }
      const saved = await client.saveVehicle({
        type,
        ...(type === "MOTORCYCLE"
          ? { plate: plate.trim().toUpperCase(), soatExpiresOn: soat, techExpiresOn: tech }
          : {}),
      });
      setVehicle(saved.type);
      setConsent(await client.checkConsent("DOCUMENT_STORAGE"));
      setMessage("Vehículo guardado.");
      setResult(null);
    });
  }

  function giveConsent() {
    void run("Registrando autorización…", async () => {
      const documents = await client.getCurrentLegalDocuments();
      const document = documents.find((item) => item.kind === "DOCUMENT_PROCESSING");
      if (!document) throw new Error("La autorización vigente no está disponible.");
      await client.grantDocumentConsent(document.id);
      setConsent(true);
    });
  }

  function selectPhoto(doc: DocumentType, camera: boolean) {
    void run(`Preparando ${DOCUMENT_LABELS[doc].toLowerCase()}…`, async () => {
      if (!(await client.checkConsent("DOCUMENT_STORAGE"))) {
        setConsent(false);
        throw new Error("Autoriza el tratamiento de documentos antes de subir archivos.");
      }
      setConsent(true);
      if (camera && !(await ImagePicker.requestCameraPermissionsAsync()).granted) {
        throw new Error("Permite el uso de la cámara en los ajustes del teléfono.");
      }
      const options: ImagePicker.ImagePickerOptions = {
        mediaTypes: ["images"],
        quality: 1,
        exif: false,
      };
      const picked = camera
        ? await ImagePicker.launchCameraAsync(options)
        : await ImagePicker.launchImageLibraryAsync(options);
      const photo = picked.assets?.[0];
      if (picked.canceled || !photo || !isMounted()) return;
      if (photo.width <= 0 || photo.height <= 0) throw new Error("No se pudo leer la imagen.");
      const context = ImageManipulator.manipulate(photo.uri);
      let fileUri: string | undefined;
      try {
        if (Math.max(photo.width, photo.height) > 1600) {
          context.resize(photo.width >= photo.height ? { width: 1600 } : { height: 1600 });
        }
        const image = await context.renderAsync();
        try {
          const small = await image.saveAsync({ compress: 0.7, format: SaveFormat.JPEG });
          fileUri = small.uri;
        } finally {
          image.release();
        }
        const info = await getInfoAsync(fileUri);
        const validation = checkDocument("image/jpeg", info.exists ? info.size : undefined);
        if (validation) throw new Error(validation);
        const expiry = doc === "SOAT" ? soat : doc === "TECH_INSPECTION" ? tech : undefined;
        if (!isMounted()) return;
        setBusy(`Subiendo ${DOCUMENT_LABELS[doc].toLowerCase()}…`);
        await client.uploadDocument(
          doc,
          { uri: fileUri, name: `${doc}.jpg`, type: "image/jpeg" },
          expiry,
        );
        setUploaded((prev) => ({ ...prev, [doc]: true }));
        setResult(null);
        setMessage("Documento subido.");
      } finally {
        context.release();
        if (fileUri) await deleteAsync(fileUri, { idempotent: true }).catch(() => undefined);
      }
    });
  }

  return (
    <View style={styles.section}>
      <Text style={styles.title}>Mi vehículo</Text>
      <Text>Elige el vehículo que vas a usar en tus entregas.</Text>
      {OPTIONS.map((option) => (
        <Action
          key={option.type}
          title={option.type === type ? `Elegido: ${option.label}` : option.label}
          disabled={Boolean(busy)}
          onPress={() => {
            setType(option.type);
          }}
        />
      ))}
      {type === "MOTORCYCLE" ? (
        <>
          <TextInput
            accessibilityLabel="Placa de la moto"
            autoCapitalize="characters"
            value={plate}
            onChangeText={setPlate}
            placeholder="Placa"
            style={styles.input}
          />
          <TextInput
            accessibilityLabel="Vencimiento del SOAT"
            value={soat}
            onChangeText={setSoat}
            placeholder="SOAT: AAAA-MM-DD"
            style={styles.input}
          />
          <TextInput
            accessibilityLabel="Vencimiento de la revisión técnico-mecánica"
            value={tech}
            onChangeText={setTech}
            placeholder="Revisión técnico-mecánica: AAAA-MM-DD"
            style={styles.input}
          />
        </>
      ) : null}
      <Action title="Guardar vehículo" disabled={Boolean(busy)} onPress={saveVehicle} />
      {vehicleSaved ? (
        <>
          <Text style={styles.title}>Mis documentos</Text>
          {consent !== true ? (
            <>
              <Text>Antes de cargar tus archivos, autoriza su uso para verificar tu registro.</Text>
              <Action
                title="Leer autorización de tratamiento"
                onPress={() => {
                  openWebPath(MOBILE_LEGAL_DOCUMENT_PATHS.privacyAuthorization);
                }}
              />
              <Action
                title="Autorizo el tratamiento de mis documentos"
                disabled={Boolean(busy)}
                onPress={giveConsent}
              />
            </>
          ) : (
            <>
              <Text>
                DOMIGOO usa la cámara solo para tomar fotos de tus documentos. También puedes elegir
                imágenes de la galería. Aquí ves las cargas de esta sesión.
              </Text>
              {requiredDocuments(type).map((doc) => (
                <View style={styles.section} key={doc}>
                  <Text>
                    {DOCUMENT_LABELS[doc]}: {uploaded[doc] ? "Subido" : "Por subir en esta sesión"}
                  </Text>
                  <Action
                    title={`Tomar foto: ${DOCUMENT_LABELS[doc]}`}
                    disabled={Boolean(busy)}
                    onPress={() => {
                      selectPhoto(doc, true);
                    }}
                  />
                  <Action
                    title={`Elegir de la galería: ${DOCUMENT_LABELS[doc]}`}
                    disabled={Boolean(busy)}
                    onPress={() => {
                      selectPhoto(doc, false);
                    }}
                  />
                </View>
              ))}
              <Text style={styles.title}>Enviar a verificación</Text>
              <Action
                title="Enviar a verificación"
                disabled={
                  Boolean(busy) ||
                  result === "PENDING_HUMAN" ||
                  !canSubmitVerification(vehicle, uploaded)
                }
                onPress={() =>
                  void run("Enviando solicitud…", async () => {
                    const current = await client.submitVerification();
                    setResult(current.status);
                    setMessage(
                      current.status === "PENDING_HUMAN"
                        ? "Recibimos tu solicitud. Te avisaremos en el estado de tu cuenta cuando termine la revisión."
                        : "Tu solicitud requiere cambios. Revisa que tus fotos, datos, placa y fechas de vencimiento estén completos y vigentes.",
                    );
                    await onUpdated().catch(() => undefined);
                  })
                }
              />
            </>
          )}
        </>
      ) : null}
      {busy ? <Text accessibilityLiveRegion="polite">{busy}</Text> : null}
      {message ? <Text accessibilityLiveRegion="polite">{message}</Text> : null}
    </View>
  );
}

function createStyles(palette: DesignPalette) {
  return StyleSheet.create({
    section: { gap: 10 },
    title: { color: palette.text, fontSize: 16, fontFamily: "DomigooMontserratBold" },
    input: {
      minHeight: 48,
      borderColor: palette.borderStrong,
      borderWidth: 1,
      borderRadius: 8,
      paddingHorizontal: 10,
    },
  });
}
