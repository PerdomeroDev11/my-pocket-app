import { Component, inject, OnInit } from "@angular/core";
import { CommonModule } from "@angular/common";
import { InvestmentMovementsListComponent } from "../../features/investments/components/investment-movements-list.component";
import { FinancialPageService } from "../../features/financial-pages/fin-page/financial-pages.service";
import { InvestmentServices } from "../../features/investments/investment.service";

@Component({
    selector: 'app-investment-page',
    standalone: true,
    imports: [CommonModule, InvestmentMovementsListComponent],
    template: `
        <div class="space-y-6">
            <app-investment-movements-list />
        </div>
    `
})
export class InvestmentPage {
}