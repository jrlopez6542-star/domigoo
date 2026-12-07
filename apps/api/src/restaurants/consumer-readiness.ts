/** B03: local controls checklist. No DB query, PII output or legal determination. */
const scopes = ["directory", "sale", "quote", "assignment", "tracking", "complaints"] as const;
type Scope = (typeof scopes)[number];
type CheckCode =
  | "DIRECTORY_SCOPE_UNCONFIRMED"
  | "OFFERER_IDENTITY_UNVERIFIED"
  | "OFFERER_SERVICE_ADDRESS_UNVERIFIED"
  | "OFFERER_PHONE_UNVERIFIED"
  | "DISCLOSURE_SCOPE_UNVERIFIED"
  | "SALE_ROLES_UNCLEAR"
  | "AVAILABILITY_NOTICE_UNVERIFIED"
  | "QUOTE_TERMS_UNVERIFIED"
  | "PAYMENT_ROLES_UNCLEAR"
  | "ASSIGNMENT_ROLES_UNCLEAR"
  | "TRACKING_NOTICE_UNVERIFIED"
  | "PQR_ACCESS_UNVERIFIED"
  | "PQR_TRACE_UNVERIFIED"
  | "PQR_OWNER_UNVERIFIED";

/** Only evidence flags: do not input names, actual IDs, addresses or case payloads. */
export type ConsumerEvidence = Readonly<{
  directoryRoleReviewed?: boolean;
  offererLegalNameAndIdChecked?: boolean;
  offererPhysicalServiceAddressChecked?: boolean;
  offererContactPhoneChecked?: boolean;
  releaseToVerifiedBuyerOrCompetentAuthorityOnly?: boolean;
  sellerAndDeliveryRolesDisclosed?: boolean;
  availabilityNoticeProcessTested?: boolean;
  priceCurrencyBreakdownValidityDisclosed?: boolean;
  directPaymentResponsibilityDisclosed?: boolean;
  assignmentResponsibilitiesDisclosed?: boolean;
  trackingAndPinLimitsDisclosed?: boolean;
  unauthenticatedRecipientHasWorkingPqrPath?: boolean;
  complaintReceiptAndFollowUpTested?: boolean;
  complaintOwnerAndEscalationDocumented?: boolean;
}>;

const checks = [
  ["directory", "directoryRoleReviewed", "DIRECTORY_SCOPE_UNCONFIRMED"],
  ["directory", "offererLegalNameAndIdChecked", "OFFERER_IDENTITY_UNVERIFIED"],
  ["directory", "offererPhysicalServiceAddressChecked", "OFFERER_SERVICE_ADDRESS_UNVERIFIED"],
  ["directory", "offererContactPhoneChecked", "OFFERER_PHONE_UNVERIFIED"],
  ["directory", "releaseToVerifiedBuyerOrCompetentAuthorityOnly", "DISCLOSURE_SCOPE_UNVERIFIED"],
  ["sale", "sellerAndDeliveryRolesDisclosed", "SALE_ROLES_UNCLEAR"],
  ["sale", "availabilityNoticeProcessTested", "AVAILABILITY_NOTICE_UNVERIFIED"],
  ["quote", "priceCurrencyBreakdownValidityDisclosed", "QUOTE_TERMS_UNVERIFIED"],
  ["quote", "directPaymentResponsibilityDisclosed", "PAYMENT_ROLES_UNCLEAR"],
  ["assignment", "assignmentResponsibilitiesDisclosed", "ASSIGNMENT_ROLES_UNCLEAR"],
  ["tracking", "trackingAndPinLimitsDisclosed", "TRACKING_NOTICE_UNVERIFIED"],
  ["complaints", "unauthenticatedRecipientHasWorkingPqrPath", "PQR_ACCESS_UNVERIFIED"],
  ["complaints", "complaintReceiptAndFollowUpTested", "PQR_TRACE_UNVERIFIED"],
  ["complaints", "complaintOwnerAndEscalationDocumented", "PQR_OWNER_UNVERIFIED"],
] as const satisfies ReadonlyArray<readonly [Scope, keyof ConsumerEvidence, CheckCode]>;

export function assessConsumerReadiness(evidence: unknown): {
  checksComplete: boolean;
  missingByFlow: Record<Scope, CheckCode[]>;
} {
  const missingByFlow: Record<Scope, CheckCode[]> = {
    directory: [],
    sale: [],
    quote: [],
    assignment: [],
    tracking: [],
    complaints: [],
  };
  const input =
    evidence !== null && typeof evidence === "object" && !Array.isArray(evidence) ? evidence : {};
  for (const [scope, flag, code] of checks) {
    // Export only predefined codes, never evidence values or any additional fields.
    if (Object.getOwnPropertyDescriptor(input, flag)?.value !== true) {
      missingByFlow[scope].push(code);
    }
  }
  const checksComplete = scopes.every((scope) => missingByFlow[scope].length === 0);
  return { checksComplete, missingByFlow };
}
