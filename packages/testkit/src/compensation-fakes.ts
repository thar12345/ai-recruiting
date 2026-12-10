import type {
  CompensationModelOutcome,
  CompensationModelPort,
  CompensationModelRequest,
} from "@provena/application";

export class FakeCompensationEstimator implements CompensationModelPort {
  readonly requests: CompensationModelRequest[] = [];

  constructor(private readonly result: CompensationModelOutcome) {}

  async estimate(
    request: CompensationModelRequest,
  ): Promise<CompensationModelOutcome> {
    this.requests.push(request);
    return this.result;
  }
}
