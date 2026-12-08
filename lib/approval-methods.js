// approval-methods.js — what Sundial_Estimate__c.Approval_Method__c says about WHO approved
// (2026-12-08, Harmon). One home for the values; every writer uses these constants.
//
//   Online          the customer or partner accepted on the public estimate page
//                   (sundial-service-public accept) — and ONLY that. This is the
//                   "Customer/Partner" group the estimates list filters on. Customers and
//                   partners cannot be told apart (Bill_To_Type__c is blank on these), so
//                   they are one group.
//   Online Booking  a Service Club truck-roll booking (club.js): approved as sold, before the
//                   customer has paid. Not an answer to an estimate the office sent, so it is
//                   kept out of the Customer/Partner group.
//   Verbal / Signed / Deposit Paid   the office recorded it (POST /service/estimates/{id}/approve).
//
// The Salesforce picklist is restricted: a value here that is not on Approval_Method__c is a
// write error, so add the picklist value in Setup BEFORE deploying a new one.

export const CUSTOMER_APPROVAL_METHOD = "Online";
export const CLUB_BOOKING_APPROVAL_METHOD = "Online Booking";
export const OFFICE_APPROVAL_METHODS = Object.freeze(["Verbal", "Signed", "Deposit Paid"]);
export const APPROVAL_METHODS = Object.freeze([CUSTOMER_APPROVAL_METHOD, ...OFFICE_APPROVAL_METHODS, CLUB_BOOKING_APPROVAL_METHOD]);

/** True when the estimate was approved by the customer / partner on the public page. */
export function isCustomerApproval(method) {
  return method === CUSTOMER_APPROVAL_METHOD;
}
