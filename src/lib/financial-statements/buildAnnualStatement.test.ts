import assert from "node:assert/strict";
import test from "node:test";
import { createSampleRetirementPlan } from "../../data/sample-plan";
import { calculateProjection } from "../calculations/retirement-engine";
import { buildAnnualStatement } from "./buildAnnualStatement";

test("annual statements map projection years and reconcile modeled net worth", () => {
  const plan = createSampleRetirementPlan();
  const projection = calculateProjection(plan);

  for (const year of projection.yearlyResults) {
    const statement = buildAnnualStatement(projection, plan, year.age);

    assert.equal(statement.age, year.age);
    assert.equal(statement.profitLoss.netSurplusDeficit, year.operatingCashflow);
    assert.equal(statement.balanceSheet.closing.netWorth, year.netWorth);
    assert.ok(Math.abs(
      statement.cashflowWaterfall.netSurplusDeficit +
      statement.cashflowWaterfall.accountWithdrawals +
      statement.cashflowWaterfall.additionalPensionFunding -
      statement.cashflowWaterfall.accountContributions +
      statement.cashflowWaterfall.unfundedCosts -
      statement.cashflowWaterfall.closingDifference,
    ) < 0.01);
    assert.ok(
      Math.abs(statement.reconciliation.unreconciledDifference) <= 0.01,
    );
    assert.ok(
      Math.abs(
        statement.balanceSheet.closing.assets.totalProjectedAssets -
          statement.balanceSheet.closing.liabilities.totalModeledLiabilities -
          year.netWorth,
      ) < 0.01,
    );
  }
});

test("the current age is presented as a baseline snapshot without annual activity", () => {
  const plan = createSampleRetirementPlan();
  const projection = calculateProjection(plan);
  const currentAge = plan.people.person1.income.currentAge;
  const statement = buildAnnualStatement(projection, plan, currentAge);

  assert.equal(statement.isBaselineSnapshot, true);
  assert.equal(statement.profitLoss.income.grossIncome, 0);
  assert.equal(statement.balanceSheet.opening.netWorth, statement.balanceSheet.closing.netWorth);
});

test("the net worth bridge reconciles an unfunded spending shortfall", () => {
  const plan = createSampleRetirementPlan();
  plan.personalDetails = { ...plan.personalDetails,
    retirementAge: 41,
    lifeExpectancy: 42,
    householdType: "single",
  };
  plan.people.person1.income.currentAge = 40;
  plan.people.person1.income.statePensionAge = 120;
  plan.people.person1.income.employment.currentSalary = 0;
  plan.people.person1.income.secondEmployment.currentSalary = 0;
  plan.people.person1.income.otherIncome = { rentalIncome: 0, otherIncome: 0 };
  plan.people.person1.income.statePension.annualAmount = 0;
  plan.people.person1.assets.isa = { currentValue: 0, monthlyContribution: 0 };
  plan.people.person1.assets.pension = {
    currentValue: 0,
    monthlyContribution: 0,
    employerContributionPercent: 0,
  };
  plan.assets.gia = { currentValue: 0, costBasis: 0, monthlyContribution: 0 };
  plan.assets.cash.currentValue = 0;
  plan.assets.otherAssets.currentValue = 0;
  plan.assets.mortgage = {
    outstandingBalance: 0,
    interestRate: 0,
    monthlyPayment: 0,
    mortgageEndAge: 42,
  };
  plan.spending.buckets = [
    {
      id: "essential",
      name: "Essential spending",
      classification: "essential",
      annualAmount: 1_000,
      inflationRate: 0,
      startAge: 40,
      endAge: 40,
    },
  ];
  plan.taxSettings.minimumCashReserve = 0;
  plan.assumptions = {
    isaRealReturn: 0,
    pensionRealReturn: 0,
    giaInterestRealYield: 0,
    giaDividendRealYield: 0,
    giaCapitalGrowthRealYield: 0,
    cashInterestRealYield: 0,
    inflationRate: 0,
  };

  const projection = calculateProjection(plan);
  const year = projection.yearlyResults[1];
  const statement = buildAnnualStatement(projection, plan, year.age);

  assert.equal(year.unfundedShortfall, 1_000);
  assert.equal(statement.reconciliation.unfundedShortfall, 1_000);
  assert.ok(Math.abs(statement.reconciliation.unreconciledDifference) <= 0.01);
});
