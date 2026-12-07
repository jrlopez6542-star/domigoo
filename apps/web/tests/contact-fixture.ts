// Only a synthetic fixture. Never serve these values outside mocked local tests.
export const CONTACT_NOTICE_MOCK = {
  id: "1c3f1dd2-0472-4e80-ac63-5e305e3e34e6",
  kind: "ORDER_CONTACT_NOTICE",
  version: "test-contacto-1",
  content: "Aviso sintético de contacto, el cliente puede decir que no.",
  contentHash: "6".repeat(64),
};

export const RESTAURANT_TERMS_MOCK = {
  id: "b91960f7-bc99-460c-94bd-1c3a42859f31",
  kind: "TERMS_RESTAURANT",
  version: "test-terminos-1",
  content: "Términos sintéticos del restaurante para esta prueba.",
  contentHash: "7".repeat(64),
};
