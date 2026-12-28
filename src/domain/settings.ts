// Open decisions (Part 4). Each temporary behaviour is a setting; replace when the business decides.
export interface Settings {
  /** O1: bottles inside full cases count towards bottle-wise and rate-wise schemes. */
  O1_count_units_in_cases: boolean;
  /** O2: enough loose units can count as a case. */
  O2_loose_make_case: boolean;
  /** O7: a PO line can use a normal scheme and also count towards a target. */
  O7_target_with_normal: boolean;
  /** Proposed: if the top two are equal, recommend neither. */
  tie_no_recommendation: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  O1_count_units_in_cases: true,
  O2_loose_make_case: false,
  O7_target_with_normal: true,
  tie_no_recommendation: true,
};

// Structural rules that follow the temporary behaviour directly (not toggles):
// O3  scheme records its case size; the PO line must use the same one.
// O4  POs are for one shop only.
// O5  multi-product schemes must record "combine" and the free product before activation.
// O6  each scheme records allowed suppliers and shops ('*' = all, stated explicitly).
// O8  targets show progress only; no rupee value, not ranked.
// O9  validity is checked on the PO date; first and last days included.
// O10 rate schemes must answer below-first / above-last before activation.
// O11 percentage is taken off the normal price of that unit on the PO line.
// O12 rate benefit compares with the full cost of the PO line without a scheme.
// O13 rising offers and O14 other benefits: not supported.
