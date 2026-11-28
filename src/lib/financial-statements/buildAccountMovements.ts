import type { ProjectionYear } from "@/types/retirement";
import type {
  AnnualAccountMovement,
  PensionAnalysis,
} from "@/types/financialStatements";

function movement(
  account: AnnualAccountMovement["account"],
  openingBalance: number,
  contributions: number,
  withdrawals: number,
  closingBalance: number,
  investmentGrowth: number,
  note?: string,
): AnnualAccountMovement {
  return {
    account,
    openingBalance,
    contributions,
    withdrawals,
    investmentGrowth,
    closingBalance,
    netChange: closingBalance - openingBalance,
    payment: null,
    note,
  };
}

export function buildAccountMovements(year: ProjectionYear): AnnualAccountMovement[] {
  return [
    movement(
      "cash",
      year.openingBalances.cash,
      year.accountContributions.cash,
      year.accountWithdrawals.cash,
      year.closingBalances.cash,
      year.accountInvestmentIncome.cash,
    ),
    movement(
      "isa",
      year.openingBalances.isa,
      year.accountContributions.isa,
      year.accountWithdrawals.isa,
      year.closingBalances.isa,
      year.accountInvestmentIncome.isa,
    ),
    movement(
      "pension",
      year.openingBalances.pension,
      year.accountContributions.pension,
      year.accountWithdrawals.pension,
      year.closingBalances.pension,
      year.accountInvestmentIncome.pension,
      "Pension withdrawals are treated as taxable drawdown by the existing model; tax-free lump sums are not separated.",
    ),
    movement(
      "gia",
      year.openingBalances.gia,
      year.accountContributions.gia,
      year.accountWithdrawals.gia,
      year.closingBalances.gia,
      year.accountInvestmentIncome.gia,
      "GIA withdrawals are disposal proceeds; any realized gains are recorded separately for tax.",
    ),
    {
      account: "property",
      openingBalance: null,
      contributions: null,
      withdrawals: null,
      investmentGrowth: null,
      closingBalance: null,
      netChange: null,
      payment: null,
      note: "Property value and growth are not included in the projection.",
    },
    {
      account: "mortgage",
      openingBalance: year.openingBalances.mortgage,
      contributions: null,
      withdrawals: null,
      investmentGrowth: null,
      closingBalance: year.mortgageBalance,
      netChange: year.mortgageBalance - year.openingBalances.mortgage,
      payment: year.mortgagePayment,
      mortgageGIARepayment: year.mortgageGIARepayment,
      note: "Mortgage payments include any overpayment; GIA-funded repayment is shown separately.",
    },
  ];
}

export function buildPensionAnalysis(year: ProjectionYear): PensionAnalysis {
  return {
    openingValue: year.openingBalances.pension,
    investmentGrowth: year.accountInvestmentIncome.pension,
    contributions: year.contributions.pensionContribution,
    employerContributions: year.contributions.employerPensionContribution,
    taxableWithdrawals: year.withdrawals.pensionWithdrawal,
    taxFreeWithdrawals: null,
    closingValue: year.pensionValue,
    remainingBalance: year.pensionValue,
    note: "The existing projection does not split pension drawdown into taxable and tax-free portions; the recorded drawdown is treated as taxable pension income.",
  };
}
