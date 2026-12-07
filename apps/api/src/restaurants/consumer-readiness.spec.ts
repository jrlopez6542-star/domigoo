import { assessConsumerReadiness, type ConsumerEvidence } from "./consumer-readiness.js";

const witnessedSyntheticChecks: Required<ConsumerEvidence> = {
  directoryRoleReviewed: true,
  offererLegalNameAndIdChecked: true,
  offererPhysicalServiceAddressChecked: true,
  offererContactPhoneChecked: true,
  releaseToVerifiedBuyerOrCompetentAuthorityOnly: true,
  sellerAndDeliveryRolesDisclosed: true,
  availabilityNoticeProcessTested: true,
  priceCurrencyBreakdownValidityDisclosed: true,
  directPaymentResponsibilityDisclosed: true,
  assignmentResponsibilitiesDisclosed: true,
  trackingAndPinLimitsDisclosed: true,
  unauthenticatedRecipientHasWorkingPqrPath: true,
  complaintReceiptAndFollowUpTested: true,
  complaintOwnerAndEscalationDocumented: true,
};

describe("B03 operational checklist using only synthetic evidence flags", () => {
  it("fails closed by flow when no evidence was supplied", () => {
    const result = assessConsumerReadiness(null);
    expect(result.checksComplete).toBe(false);
    expect(result.missingByFlow.directory).toContain("OFFERER_SERVICE_ADDRESS_UNVERIFIED");
    expect(result.missingByFlow.complaints).toContain("PQR_ACCESS_UNVERIFIED");
    expect(result.missingByFlow.quote).toContain("QUOTE_TERMS_UNVERIFIED");
  });

  it("does not consider a pickup address proof of physical service address", () => {
    const result = assessConsumerReadiness({
      ...witnessedSyntheticChecks,
      offererPhysicalServiceAddressChecked: false,
      branchPickupAddress: "synthetic pickup",
    });
    expect(result.checksComplete).toBe(false);
    expect(result.missingByFlow.directory).toEqual(["OFFERER_SERVICE_ADDRESS_UNVERIFIED"]);
    expect(JSON.stringify(result)).not.toContain("synthetic pickup");
  });

  it("rejects truthy non-booleans, inherited flags and accessors; returns no given PII", () => {
    const input = Object.assign(Object.create(witnessedSyntheticChecks) as object, {
      offererLegalNameAndIdChecked: "true",
      irrelevantPrivateField: "SYNTHETIC-SENSITIVE",
    });
    Object.defineProperty(input, "offererContactPhoneChecked", {
      get() {
        throw new Error("getter should not run");
      },
    });
    const result = assessConsumerReadiness(input);
    expect(result.checksComplete).toBe(false);
    expect(result.missingByFlow.directory).toContain("OFFERER_IDENTITY_UNVERIFIED");
    expect(result.missingByFlow.directory).toContain("OFFERER_PHONE_UNVERIFIED");
    expect(result.missingByFlow.sale).toContain("SALE_ROLES_UNCLEAR");
    expect(JSON.stringify(result)).not.toContain("SYNTHETIC-SENSITIVE");
  });

  it("marks evidence checks complete only when all flags are explicitly checked", () => {
    const result = assessConsumerReadiness(witnessedSyntheticChecks);
    expect(result.checksComplete).toBe(true);
    expect(Object.values(result.missingByFlow)).toEqual([[], [], [], [], [], []]);
  });
});
