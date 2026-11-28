export type HouseholdType = "single" | "joint";

export type ScenarioType = "conservative" | "expected" | "optimistic";

export type AccountType = "cash" | "gia" | "isa" | "pension";

export type WithdrawalSource = AccountType;

export type ProjectionStatus = "green" | "amber" | "red";

export type TaxJurisdiction = "england" | "scotland" | "wales" | "northern-ireland";

export type PersonKey = "person1" | "person2";

export interface PersonalDetails {
  retirementAge: number;
  partnerRetirementDelayYears: number;
  lifeExpectancy: number;
  householdType: HouseholdType;
}

export interface InvestmentAccount {
  currentValue: number;
  monthlyContribution: number;
}

export interface PensionAccount extends InvestmentAccount {
  employerContributionPercent: number;
}

export interface GeneralInvestmentAccount extends InvestmentAccount {
  costBasis: number;
}

export interface CashAccount {
  currentValue: number;
}

export interface OtherAssets {
  currentValue: number;
}

export interface Mortgage {
  outstandingBalance: number;
  interestRate: number;
  monthlyPayment: number;
  mortgageEndAge: number;
}

export type MortgageType = "residential" | "buy-to-let";

export type MortgageRateMethod =
  | "base-plus-margin"
  | "keep-current-rate"
  | "manual-rate";

export type MortgageRepaymentType = "repayment" | "interest-only";

export type MortgageRepaymentStrategy =
  | "sale-of-property"
  | "investments"
  | "pension-lump-sum"
  | "other";

export type MortgageEndOfTermTreatment = "rollover" | "repay-from-gia";

export interface MortgageConfiguration {
  name: string;
  type: MortgageType;
  currentFixedRate: number;
  fixedMonthsRemaining: number;
  assumeRemortgage: boolean;
  futureRateMethod: MortgageRateMethod;
  baseRate: number;
  margin: number;
  futureMortgageRate: number;
  annualMortgageOverpaymentTarget: number;
  endOfTermTreatment: MortgageEndOfTermTreatment;
  repaymentType: MortgageRepaymentType;
  repaymentStrategy: MortgageRepaymentStrategy;
  rentalIncome: number;
  managementCosts: number;
  maintenanceCosts: number;
  voidPeriodAllowance: number;
}

export type PropertyType =
  | "main-residence"
  | "buy-to-let"
  | "holiday-home"
  | "second-property";

export interface PropertyInformation {
  estimatedValue: number;
  type: PropertyType;
  expectedGrowthRate: number;
  futureSaleAge: number;
  downsizeAge: number;
  equityReleaseAge: number;
  notes: string;
}

export interface Assets {
  gia: GeneralInvestmentAccount;
  cash: CashAccount;
  otherAssets: OtherAssets;
  mortgage: Mortgage;
}

export interface EmploymentIncome {
  currentSalary: number;
  annualSalaryGrowthRate: number;
}

export interface SecondEmploymentIncome {
  currentSalary: number;
  annualSalaryGrowthRate: number;
  startAge: number;
  startAtRetirementAge: boolean;
  endAge: number;
}

export interface OtherIncome {
  rentalIncome: number;
  otherIncome: number;
}

export interface StatePension {
  annualAmount: number;
}

export interface Income {
  currentAge: number;
  statePensionAge: number;
  employment: EmploymentIncome;
  secondEmployment: SecondEmploymentIncome;
  otherIncome: OtherIncome;
  statePension: StatePension;
}

export interface PersonPlan {
  income: Income;
  assets: {
    isa: InvestmentAccount;
    pension: PensionAccount;
  };
}

export interface SpendingBucket {
  id: string;
  name: string;
  classification: "essential" | "discretionary";
  annualAmount: number;
  inflationRate: number;
  startAge: number;
  endAge: number;
}

export interface SpendingPlan {
  buckets: SpendingBucket[];
  discretionarySpendingAdjustmentPercent: number;
}

export interface Assumptions {
  isaRealReturn: number;
  pensionRealReturn: number;
  giaInterestRealYield: number;
  giaDividendRealYield: number;
  giaCapitalGrowthRealYield: number;
  cashInterestRealYield: number;
  inflationRate: number;
}

export interface TaxSettings {
  jurisdiction: TaxJurisdiction;
  usePensionTaxFreeCash: boolean;
  pensionTaxFreeCashAlreadyTaken: Record<PersonKey, number>;
  minimumCashReserve: number;
  optimiseTaxAutomatically: boolean;
  accumulationPriority: AccountType[];
  withdrawalPriority: AccountType[];
  pensionStrategy: PensionStrategy;
}

export type PensionStrategy = "preserve" | "proportional" | "exhaust-first";

export interface Scenario {
  name: ScenarioType;
  returnAdjustment: number;
}

export interface RetirementPlan {
  personalDetails: PersonalDetails;
  people: Record<PersonKey, PersonPlan>;
  assets: Assets;
  mortgageConfiguration: MortgageConfiguration;
  propertyInformation: PropertyInformation;
  spending: SpendingPlan;
  assumptions: Assumptions;
  taxSettings: TaxSettings;
  scenario: ScenarioType;
}

export interface ContributionBreakdown {
  isaContribution: number;
  isaContributionFunding: {
    cash: number;
    gia: number;
  };
  pensionContribution: number;
  employerPensionContribution: number;
  giaContribution: number;
  byPerson: Record<
    PersonKey,
    {
      isaContribution: number;
      pensionContribution: number;
      employerPensionContribution: number;
    }
  >;
}

export interface WithdrawalBreakdown {
  cashWithdrawal: number;
  giaWithdrawal: number;
  isaWithdrawal: number;
  pensionWithdrawal: number;
  byPerson: Record<
    PersonKey,
    { isaWithdrawal: number; pensionWithdrawal: number }
  >;
}

export interface AccountProjectionBreakdown {
  isa: number;
  pension: number;
  gia: number;
  cash: number;
}

export interface InvestmentGrowthBreakdown {
  isa: number;
  pension: number;
  giaInterest: number;
  giaDividends: number;
  giaCapitalGrowth: number;
  cashInterest: number;
}

export interface AnnualPersonIncome {
  age: number;
  salaryIncome: number;
  secondSalaryIncome: number;
  rentalIncome: number;
  otherIncomeAmount: number;
  statePensionIncome: number;
  interestIncome: number;
  dividendIncome: number;
  pensionDrawdownIncome: number;
  realizedCapitalGains: number;
  totalIncome: number;
}

export interface AnnualLedgerBalances extends AccountProjectionBreakdown {
  otherAssets: number;
  mortgage: number;
}

export interface AnnualLedgerReconciliation {
  openingAssets: number;
  closingAssets: number;
  openingNetWorth: number;
  closingNetWorth: number;
  cashflowDifference: number;
  assetDifference: number;
  mortgageDifference: number;
  netWorthDifference: number;
  accountDifferences: AccountProjectionBreakdown;
  isReconciled: boolean;
}

export interface AnnualSpendingItem {
  name: string;
  classification: "essential" | "discretionary";
  amount: number;
}

export interface AnnualTaxBand {
  label: string;
  taxableIncome: number;
  rate: number;
  taxDue: number;
}

export interface AnnualMarginalTaxRates {
  incomeTax: number;
  nationalInsurance: number;
  combined: number;
}

export interface AnnualCashflowLedger {
  age: number;
  periodStartAge: number;
  taxYear: number;

  openingBalances: AnnualLedgerBalances;
  closingBalances: AnnualLedgerBalances;
  accountContributions: AccountProjectionBreakdown;
  accountWithdrawals: AccountProjectionBreakdown;
  nominalReturns: AccountProjectionBreakdown;
  externalIncome: number;
  additionalPensionFunding: number;
  totalAccountContributions: number;
  totalAccountWithdrawals: number;
  unfundedCosts: number;
  totalMortgagePayments: number;
  operatingCashflow: number;
  reconciliation: AnnualLedgerReconciliation;

  salaryIncome: number;
  secondSalaryIncome: number;
  rentalIncome: number;
  otherIncome: number;
  statePensionIncome: number;
  interestIncome: number;
  dividendIncome: number;
  pensionDrawdownIncome: number;
  taxablePensionDrawdown: number;
  pensionTaxFreeWithdrawals: Record<PersonKey, number>;
  remainingPensionTaxFreeAllowance: Record<PersonKey, number>;
  realizedCapitalGains: number;
  totalIncome: number;
  tax: TaxResult;
  personIncomes: Record<PersonKey, AnnualPersonIncome>;
  personTaxes: Record<PersonKey, TaxResult>;
  personTaxBands: Record<PersonKey, AnnualTaxBand[]>;
  personMarginalTaxRates: Record<PersonKey, AnnualMarginalTaxRates | null>;

  spending: number;
  essentialSpending: number;
  discretionarySpending: number;
  spendingItems: AnnualSpendingItem[];
  mortgagePayment: number;
  mortgageInterest: number;
  mortgageOverpayment: number;
  mortgageGIARepayment: number;
  mortgageBalance: number;
  contributions: ContributionBreakdown;
  withdrawals: WithdrawalBreakdown;
  unfundedShortfall: number;
  unpaidMortgagePayment: number;

  accountNetContributions: AccountProjectionBreakdown;
  accountInvestmentIncome: AccountProjectionBreakdown;
  investmentGrowthBreakdown: InvestmentGrowthBreakdown;
  investmentGrowth: number;
  netCashflow: number;

  isaValue: number;
  pensionValue: number;
  personIsaValues: Record<PersonKey, number>;
  personPensionValues: Record<PersonKey, number>;
  giaValue: number;
  giaCostBasis: number;
  cashValue: number;
  otherAssetsValue: number;
  totalInvestedAssets: number;
  netWorth: number;
}

export type ProjectionYear = AnnualCashflowLedger;

export interface RetirementSummary {
  currentNetWorth: number;
  retirementNetWorth: number;
  finalEstateValue: number;
  ageAssetsRunOut: number | null;
  financialIndependenceAge: number | null;
  totalRetirementSpending: number;
  status: ProjectionStatus;
}

export interface ProjectionResult {
  scenario: ScenarioType;
  effectiveAssumptions: Assumptions;
  yearlyResults: ProjectionYear[];
  summary: RetirementSummary;
}

export interface TaxInputs {
  taxYear: number;
  inflationRate: number;
  jurisdiction: TaxJurisdiction;
  age: number;
  statePensionAge: number;
  employmentIncomes: number[];
  rentalProfit: number;
  otherTaxableIncome: number;
  pensionIncome: number;
  statePensionIncome: number;
  savingsInterest: number;
  dividendIncome: number;
  capitalGains: number;
  pensionContributions?: number;
}

export interface TaxResult {
  grossIncome: number;
  personalAllowance: number;
  taxableIncome: number;
  incomeTax: number;
  nationalInsurance: number;
  capitalGainsTax: number;
  totalTax: number;
}

export interface SimulationInputs {
  simulations: number;
  expectedReturn: number;
  volatility: number;
}

export interface SimulationOutcome {
  success: boolean;
  endingValue: number;
  ageAssetsRunOut: number | null;
}

export interface SimulationResult {
  successRate: number;
  medianEndingValue: number;
  bestCaseEndingValue: number;
  worstCaseEndingValue: number;
  outcomes: SimulationOutcome[];
}

export type MonteCarloSimulator = (
  inputs: SimulationInputs,
  plan: RetirementPlan,
) => SimulationResult;

export interface SavedPlan {
  version: 1;
  savedAt: string;
  plan: RetirementPlan;
}
