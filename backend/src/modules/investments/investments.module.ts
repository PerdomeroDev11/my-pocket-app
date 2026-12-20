import { forwardRef, Module } from "@nestjs/common";
import { InvestmentsService } from "./investments.service";
import { StockPricesModule } from "@/apis/stock-prices/stock-prices.module";
import { InvestmentController } from "./investments.controller";
import { MovementsModule } from "../movements/movements.module";

@Module({
    providers: [InvestmentsService],
    imports:[
        StockPricesModule,
        forwardRef(() => MovementsModule)
    ],
    controllers: [InvestmentController],
    exports: [InvestmentsService],
})
export class InvestmentsModule{}