import {
  deliveryFeeHint,
  DELIVERY_FEE_NOT_QUOTED_HINT,
  formatCop,
  parseDeliveryFee,
  validateAgreedDeliveryFee,
} from "./delivery-fee.js";

describe("ORDEN 040 - valor acordado del domicilio vs tarifa mínima publicada", () => {
  it("parseDeliveryFee solo acepta pesos enteros no negativos que caben en un entero de 32 bits", () => {
    expect(parseDeliveryFee("6000")).toBe(6000);
    expect(parseDeliveryFee(" 0 ")).toBe(0);
    expect(parseDeliveryFee("")).toBeNull();
    expect(parseDeliveryFee("-1")).toBeNull();
    expect(parseDeliveryFee("6000.5")).toBeNull();
    expect(parseDeliveryFee("6.000")).toBeNull();
    expect(parseDeliveryFee("1e3")).toBeNull();
    expect(parseDeliveryFee("2147483647")).toBe(2147483647);
    expect(parseDeliveryFee("2147483648")).toBeNull();
  });

  it("rechaza un valor menor a la mínima con un mensaje claro y acepta igual o mayor", () => {
    const minimum = 6000;
    expect(validateAgreedDeliveryFee("5999", minimum)).toBe(
      `El valor del domicilio (${formatCop(5999)}) no puede ser menor a la tarifa mínima publicada (${formatCop(6000)}). Registra un valor igual o mayor.`,
    );
    expect(validateAgreedDeliveryFee("6000", minimum)).toBeNull();
    expect(validateAgreedDeliveryFee("9500", minimum)).toBeNull();
  });

  it("sin cotización solo valida el formato: la API es la autoridad al publicar", () => {
    expect(validateAgreedDeliveryFee("100", null)).toBeNull();
    expect(validateAgreedDeliveryFee("abc", null)).toContain("pesos enteros");
  });

  it("el texto de ayuda explica el mínimo, que el valor puede ser mayor y nunca menor", () => {
    expect(deliveryFeeHint(null)).toBe(DELIVERY_FEE_NOT_QUOTED_HINT);
    const hint = deliveryFeeHint(6000);
    expect(hint).toContain("Tarifa mínima publicada");
    expect(hint).toContain("igual o mayor");
    expect(hint).toContain("nunca menor");
  });
});
