import type {
  ProjectionYear,
  RetirementPlan,
} from "@/types/retirement";
import type {
  ProfitLossStatement,
  StatementLineItem,
} from "@/types/financialStatements";

function incomeTaxSources(year: ProjectionYear): StatementLineItem[] {
  return [
    { label: "Employment income", amount: year.salaryIncome },
    {
      label: "Second / post retirement employment income",
      amount: year.secondSalaryIncome,
    },
    { label: "Rental income", amount: year.rentalIncome },
    { label: "State Pension", amount: year.statePensionIncome },
    { label: "Taxable private pension drawdown", amount: year.taxablePensionDrawdown },
    {
      label: "Interest income",
      amount: year.interestIncome,
      note: "The tax calculation excludes negative savings interest.",
    },
    { label: "Dividend income", amount: year.dividendIncome },
    { label: "Other taxable income", amount: year.otherIncome },
  ];
}

export function buildProfitLossStatement(
  year: ProjectionYear,
  plan: RetirementPlan,
): ProfitLossStatement {
  const marginalRates: ProfitLossStatement["tax"]["marginalRates"] =
    year.age === year.periodStartAge
      ? []
      : (["person1", "person2"] as const)
          .filter(
            (person) =>
              person === "person1" ||
              plan.personalDetails.householdType === "joint",
          )
          .map((person) => ({
            person,
            rates: year.personMarginalTaxRates[person],
          }))
          .flatMap(({ person, rates }) =>
            rates ? [{ person, rate: rates.combined }] : [],
          );
  const taxFreeCash = year.withdrawals.cashWithdrawal;
  const taxFreeIsa = year.withdrawals.isaWithdrawal;
  const taxFreePension = year.pensionTaxFreeWithdrawals.person1 +
    year.pensionTaxFreeWithdrawals.person2;
  const incomeTaxSourcesBreakdown = incomeTaxSources(year);

  return {
    age: year.age,
    periodStartAge: year.periodStartAge,
    taxYear: year.taxYear,
    isBaselineSnapshot: year.age === year.periodStartAge,
    income: {
      employmentIncome: year.salaryIncome,
      secondEmploymentIncome: year.secondSalaryIncome,
      rentalIncome: year.rentalIncome,
      statePensionIncome: year.statePensionIncome,
      pensionDrawdown: year.taxablePensionDrawdown,
      interestIncome: year.interestIncome,
      dividendIncome: year.dividendIncome,
      otherTaxableIncome: year.otherIncome,
      grossIncome: year.externalIncome,
      taxableIncomeTotal: year.tax.grossIncome,
      unsupportedSources: [
        "Bonus income",
        "Defined benefit pension",
        "Annuity income",
      ],
    },
    taxFreeWithdrawals: {
      cash: taxFreeCash,
      isa: taxFreeIsa,
      pension: taxFreePension,
      total: taxFreeCash + taxFreeIsa + taxFreePension,
      giaDisposalProceeds: year.withdrawals.giaWithdrawal,
      unsupportedSources: [
        "Premium Bond winnings",
        "Other tax-free income",
      ],
    },
    tax: {
      incomeTax: year.tax.incomeTax,
      capitalGainsTax: year.tax.capitalGainsTax,
      dividendTax: null,
      nationalInsurance: year.tax.nationalInsurance,
      otherTaxes: null,
      totalTax: year.tax.totalTax,
      effectiveTaxRate:
        year.tax.grossIncome > 0
          ? year.tax.totalTax / year.tax.grossIncome
          : null,
      marginalRates,
      taxableIncomeSources: incomeTaxSourcesBreakdown,
      bandUsage: null,
    },
    spending: {
      plannedSpending: year.spending,
      mortgagePayments: year.totalMortgagePayments,
      totalSpending: year.spending + year.totalMortgagePayments,
      categoryBreakdown: null,
    },
    grossIncome: year.externalIncome,
    netSurplusDeficit: year.operatingCashflow,
    unfundedShortfall: year.unfundedShortfall,
    notes: [
      "Individual spending categories are shown in the annual waterfall.",
      "Dividend tax is included in income tax by the existing tax model and is not reported separately.",
      "The model does not separately identify bonus, defined benefit pension, or annuity income.",
      "Cash and ISA withdrawals are capital withdrawals, not additional taxable income. GIA disposal proceeds are shown separately; realized gains are reported in the tax calculation.",
    ],
  };
}
