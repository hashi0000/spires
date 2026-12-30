export function resolveCustomerDocument(booking: any, requested?: string): {
  type: string;
  title: string;
  filenamePrefix: string;
  subject: string;
  confirmed: boolean;
  showReviewInvite: boolean;
  paymentPanelTitle: string;
};
