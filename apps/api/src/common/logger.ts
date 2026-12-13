import { ConsoleLogger } from "@nestjs/common";
export class FastJsonLogger extends ConsoleLogger {
  constructor() {
    super({ json: true, colors: false });
  }
}
