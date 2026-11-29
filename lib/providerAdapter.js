// lib/providerAdapter.js — Phase 4 Provider Adapter Interface
// Allows real lender / insurer / payment APIs to replace simulated providers cleanly.

class SimulatedProviderAdapter {
  constructor(providerDoc) {
    this.provider = providerDoc;
  }

  get isSimulated() {
    return true;
  }

  async submitApplication(application) {
    return {
      externalRef: `SIM-${Date.now().toString(36).toUpperCase()}`,
      status: 'under_review',
      isSimulated: true,
      message: `Queued in simulated provider console (${this.provider.name}).`,
      submittedAt: new Date().toISOString(),
    };
  }

  async checkStatus(externalRef) {
    return {
      externalRef,
      isSimulated: true,
      note: 'Status is managed in the MotoSheba Simulated Provider Console.',
    };
  }
}

function getProviderAdapter(providerDoc) {
  // Future Phase 4: switch on providerDoc.adapterKey for real bank/insurer APIs
  return new SimulatedProviderAdapter(providerDoc);
}

module.exports = { SimulatedProviderAdapter, getProviderAdapter };
