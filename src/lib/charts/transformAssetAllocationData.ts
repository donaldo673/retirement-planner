import type { ProjectionYear } from "@/types/retirement";
import type { AssetAllocationPoint } from "@/types/charts";

export function transformAssetAllocationData(
  yearlyResults: readonly ProjectionYear[],
): AssetAllocationPoint[] {
  return yearlyResults.map((year) => ({
    age: year.age,
    pension: year.closingBalances.pension,
    isa: year.closingBalances.isa,
    gia: year.closingBalances.gia,
    cash: year.closingBalances.cash,
  }));
}
