use aiken/collection/dict
use aiken/collection/list
use aiken/crypto.{VerificationKeyHash}
use cardano/address.{Credential, Script, VerificationKey, from_script, from_verification_key}
use cardano/assets.{AssetName, PolicyId, from_asset, from_lovelace, tokens}
use cardano/transaction.{InlineDatum}
use cardano/transaction.{Input, NoDatum, Output, OutputReference, Transaction, placeholder}

/// On-chain audit trail for money leaving the protocol (see `spec/receipt.md`).
///
/// Every disbursement mints exactly one receipt token: a treasury payout, a
/// vesting claim, or a vesting recovery. The policy does not decide who may be
/// paid — the source contract does — it only witnesses that one of the watched
/// sources was spent and pins the receipt to the auditor.
///
/// Parameters:
/// - `sources`: payment credentials whose outflows are receipted (the treasury
///   script and the vesting script).
/// - `auditor`: the key hash that receives every receipt.
/// - `categories`: the accounting labels a receipt may declare (e.g. payroll,
///   grant, contractor, recovery). A receipt whose inline datum names another
///   category is rejected.
pub type Action {
  Mint
}

/// A watched outflow source: the treasury or the vesting script.
pub type Sources =
  List<Credential>

/// The allowed accounting labels.
pub type Categories =
  List<ByteArray>

/// The inline datum the receipt output must carry: `Constr 0 [category]`.
pub type ReceiptDatum {
  category: ByteArray,
}

validator disbursement_receipt(
  sources: Sources,
  auditor: VerificationKeyHash,
  categories: Categories,
) {
  mint(rdmr: Action, policy_id: PolicyId, tx: Transaction) {
    let Transaction { inputs, outputs, mint, .. } = tx
    // Exactly one asset of this policy moves, and it is a mint of one unit.
    expect [Pair(asset_name, quantity)] =
      mint |> tokens(policy_id) |> dict.to_pairs()
    let Mint = rdmr
    and {
      quantity == 1,
      // At least one watched source and one category must be configured.
      !list.is_empty(sources),
      !list.is_empty(categories),
      spends_source(inputs, sources),
      // The receipt lands with the auditor, labelled with an allowed category.
      receipt_to_auditor(outputs, policy_id, asset_name, auditor, categories),
    }
  }

  else(_) {
    fail
  }
}

fn spends_source(inputs: List<Input>, sources: List<Credential>) -> Bool {
  list.any(
    inputs,
    fn(input) {
      list.any(sources, fn(source) { input.output.address.payment_credential == source })
    },
  )
}

fn receipt_to_auditor(
  outputs: List<Output>,
  policy_id: PolicyId,
  asset_name: AssetName,
  auditor: VerificationKeyHash,
  categories: Categories,
) -> Bool {
  // Exactly one output pays the auditor with one unit of the receipt token. A
  // missing, duplicated or mis-locked receipt rejects the transaction.
  expect [receipt] =
    list.filter(
      outputs,
      fn(output) {
        output.address.payment_credential == VerificationKey(auditor)
          && dict.get(tokens(output.value, policy_id), asset_name) == Some(1)
      },
    )
  expect InlineDatum(data) = receipt.datum
  expect ReceiptDatum { category } = data
  list.any(categories, fn(allowed) { allowed == category })
}

// --------------------------------- TESTS --------------------------------------

const treasury_hash =
  #"11111111111111111111111111111111111111111111111111111111"

const vesting_hash =
  #"55555555555555555555555555555555555555555555555555555555"

const auditor_hash =
  #"22222222222222222222222222222222222222222222222222222222"

const other_hash =
  #"33333333333333333333333333333333333333333333333333333333"

const receipt_policy =
  #"44444444444444444444444444444444444444444444444444444444"

const receipt_name = "receipt"

fn watched_sources() -> List<Credential> {
  [Script(treasury_hash), Script(vesting_hash)]
}

fn allowed_categories() -> List<ByteArray> {
  ["payroll", "grant", "contractor", "recovery", "bonus"]
}

fn mock_output(address, value) -> Output {
  Output { address, value, datum: NoDatum, reference_script: None }
}

fn mock_source_input(hash) -> Input {
  mock_source_input_at(hash, 0)
}

fn mock_source_input_at(hash, index) -> Input {
  Input {
    output_reference: OutputReference { transaction_id: #"00", output_index: index },
    output: mock_output(from_script(hash), from_lovelace(5_000_000)),
  }
}

fn mock_wallet_input() -> Input {
  Input {
    output_reference: OutputReference { transaction_id: #"00", output_index: 1 },
    output: mock_output(
      from_verification_key(other_hash),
      from_lovelace(5_000_000),
    ),
  }
}

fn receipt_output_to(hash) -> Output {
  Output {
    address: from_verification_key(hash),
    value: from_asset(receipt_policy, receipt_name, 1),
    datum: InlineDatum(ReceiptDatum { category: "payroll" }),
    reference_script: None,
  }
}

fn run_mint(tx: Transaction) -> Bool {
  disbursement_receipt.mint(
    watched_sources(),
    auditor_hash,
    allowed_categories(),
    Mint,
    receipt_policy,
    tx,
  )
}

fn base_tx() -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [mock_source_input(treasury_hash)],
    outputs: [receipt_output_to(auditor_hash)],
    mint: from_asset(receipt_policy, receipt_name, 1),
  }
}

test success_receipt_on_treasury_spend() {
  run_mint(base_tx())
}

test success_receipt_on_vesting_claim() {
  run_mint(Transaction {
    ..base_tx(),
    inputs: [mock_source_input(vesting_hash)],
  })
}

test fail_without_watched_source() fail {
  run_mint(Transaction { ..base_tx(), inputs: [mock_wallet_input()] })
}

test fail_no_sources_configured() fail {
  disbursement_receipt.mint(
    [],
    auditor_hash,
    allowed_categories(),
    Mint,
    receipt_policy,
    base_tx(),
  )
}

test fail_no_categories_configured() fail {
  disbursement_receipt.mint(
    watched_sources(),
    auditor_hash,
    [],
    Mint,
    receipt_policy,
    base_tx(),
  )
}

test success_bonus_category() {
  let bonus = Output {
    address: from_verification_key(auditor_hash),
    value: from_asset(receipt_policy, receipt_name, 1),
    datum: InlineDatum(ReceiptDatum { category: "bonus" }),
    reference_script: None,
  }
  run_mint(Transaction { ..base_tx(), outputs: [bonus] })
}

test fail_unknown_category() fail {
  let wrong = Output {
    address: from_verification_key(auditor_hash),
    value: from_asset(receipt_policy, receipt_name, 1),
    datum: InlineDatum(ReceiptDatum { category: "lottery" }),
    reference_script: None,
  }
  run_mint(Transaction { ..base_tx(), outputs: [wrong] })
}

test fail_receipt_without_datum() fail {
  let bare = mock_output(
    from_verification_key(auditor_hash),
    from_asset(receipt_policy, receipt_name, 1),
  )
  run_mint(Transaction { ..base_tx(), outputs: [bare] })
}

test fail_receipt_goes_elsewhere() fail {
  run_mint(Transaction { ..base_tx(), outputs: [receipt_output_to(other_hash)] })
}

test fail_two_receipts_in_one_tx() fail {
  run_mint(Transaction {
    ..base_tx(),
    mint: from_asset(receipt_policy, receipt_name, 2),
  })
}

test fail_burn_receipt() fail {
  run_mint(Transaction {
    ..base_tx(),
    mint: from_asset(receipt_policy, receipt_name, -1),
  })
}

test fail_mint_other_policy() fail {
  run_mint(Transaction {
    ..base_tx(),
    mint: from_asset(other_hash, receipt_name, 1),
  })
}

// More than one watched source spent in the same transaction: still one
// receipt, and the policy must not require every source to appear.
test success_two_sources_spent() {
  run_mint(Transaction {
    ..base_tx(),
    inputs: [
      mock_source_input_at(treasury_hash, 0),
      mock_source_input_at(vesting_hash, 1),
    ],
  })
}

// Any category in the configured list is accepted, not just "payroll".
test success_recovery_category() {
  let recovery = Output {
    address: from_verification_key(auditor_hash),
    value: from_asset(receipt_policy, receipt_name, 1),
    datum: InlineDatum(ReceiptDatum { category: "recovery" }),
    reference_script: None,
  }
  run_mint(Transaction { ..base_tx(), outputs: [recovery] })
}

// Two outputs could both look like the receipt; the rule is exactly one.
test fail_two_receipt_outputs() fail {
  let second = Output {
    address: from_verification_key(auditor_hash),
    value: from_asset(receipt_policy, receipt_name, 1),
    datum: InlineDatum(ReceiptDatum { category: "payroll" }),
    reference_script: None,
  }
  run_mint(Transaction {
    ..base_tx(),
    outputs: [receipt_output_to(auditor_hash), second],
  })
}

// The inline datum must decode as a ReceiptDatum; arbitrary data is rejected.
test fail_malformed_datum() fail {
  let bad = Output {
    address: from_verification_key(auditor_hash),
    value: from_asset(receipt_policy, receipt_name, 1),
    datum: InlineDatum(42),
    reference_script: None,
  }
  run_mint(Transaction { ..base_tx(), outputs: [bad] })
}

// The auditor is a verification key. A script credential with the same bytes
// must not be accepted as the destination.
test fail_auditor_script_credential() fail {
  let to_script = Output {
    address: from_script(auditor_hash),
    value: from_asset(receipt_policy, receipt_name, 1),
    datum: InlineDatum(ReceiptDatum { category: "payroll" }),
    reference_script: None,
  }
  run_mint(Transaction { ..base_tx(), outputs: [to_script] })
}

// The auditor output must carry exactly one receipt unit, not two.
test fail_receipt_quantity_two() fail {
  let doubled = Output {
    address: from_verification_key(auditor_hash),
    value: from_asset(receipt_policy, receipt_name, 2),
    datum: InlineDatum(ReceiptDatum { category: "payroll" }),
    reference_script: None,
  }
  run_mint(Transaction { ..base_tx(), outputs: [doubled] })
}

// The minted asset name is part of the receipt identity.
test fail_wrong_asset_name() fail {
  run_mint(Transaction {
    ..base_tx(),
    mint: from_asset(receipt_policy, "other", 1),
  })
}

// More than one unit minted is not a one-shot receipt.
test fail_mint_quantity_three() fail {
  run_mint(Transaction {
    ..base_tx(),
    mint: from_asset(receipt_policy, receipt_name, 3),
  })
}

// Paying the auditor without the receipt token does not satisfy the rule.
test fail_receipt_output_without_token() fail {
  run_mint(Transaction {
    ..base_tx(),
    outputs: [mock_output(from_verification_key(auditor_hash), from_lovelace(2_000_000))],
  })
}

// The auditor may receive other outputs (e.g. a plain payment). Only one output
// must carry the receipt token; the rule is not "the auditor gets nothing else".
test success_auditor_gets_other_output() {
  run_mint(Transaction {
    ..base_tx(),
    outputs: [
      receipt_output_to(auditor_hash),
      mock_output(from_verification_key(auditor_hash), from_lovelace(2_000_000)),
    ],
  })
}
