import { forwardRef, Module} from "@nestjs/common";
import { MovementsService } from "./movements.service";
import { MovementsController } from "./movements.controller";
import { InvestmentsModule } from "../investments/investments.module";

@Module({
    imports: [forwardRef(() => InvestmentsModule)],
    controllers: [MovementsController],
    providers: [MovementsService],
    exports: [MovementsService]
})
export class MovementsModule {}
