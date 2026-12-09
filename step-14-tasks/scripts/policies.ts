export interface CompanyPolicyDocument {
  documentId: string;
  title: string;
  rules: string[];
}

export interface CompanyPolicy {
  name: string;
  documents: CompanyPolicyDocument[];
}

/**
 * Short sales policies for two companies. Company B's discount limit is lower
 * than company A's, so the same question gets a different, company-specific
 * answer.
 */
export const COMPANY_POLICIES: CompanyPolicy[] = [
  {
    name: "Karachi Foods",
    documents: [
      {
        documentId: "discounts",
        title: "Discount policy",
        rules: [
          "The maximum discount for a new customer is 10%.",
          "Customers with more than one year of order history may receive up to 15%.",
          "Any discount above the limit needs a manager's written approval.",
        ],
      },
      {
        documentId: "returns",
        title: "Returns policy",
        rules: [
          "Unopened goods may be returned within 30 days with the original invoice.",
          "Opened perishable items are not accepted for return.",
          "Damaged deliveries must be reported within 48 hours and are replaced free of charge.",
        ],
      },
      {
        documentId: "credit-terms",
        title: "Credit terms",
        rules: [
          "New customers pay cash or bank transfer for their first three orders.",
          "Thirty-day credit is available after the first three paid orders.",
          "Overdue credit blocks new orders until the balance is cleared.",
        ],
      },
    ],
  },
  {
    name: "Lahore Mart",
    documents: [
      {
        documentId: "discounts",
        title: "Discount policy",
        rules: [
          "The maximum discount for a new customer is 5%.",
          "Loyalty customers receive up to 12% after twelve months.",
          "Discounts above 5% require the branch manager's approval.",
        ],
      },
      {
        documentId: "returns",
        title: "Returns policy",
        rules: [
          "Unopened goods may be returned within 14 days with the receipt.",
          "Opened perishable items are not accepted for return.",
          "Damaged deliveries must be reported within 24 hours for a free replacement.",
        ],
      },
      {
        documentId: "credit-terms",
        title: "Credit terms",
        rules: [
          "New customers pay in full for the first five orders.",
          "Forty-five-day credit is available to approved accounts only.",
          "Overdue credit blocks new orders until the balance is cleared.",
        ],
      },
    ],
  },
];
