import { Component, inject, input } from '@angular/core';
import { ModalService } from '../../../../../shared/services/modal.service';
import { FinancialPageService } from '../../../fin-page/financial-pages.service';
import { CreateMovementComponent } from './create-movement.component';
import { BalancesServices } from '../../../../balances/balances.service';
import { CategoriesService } from '../../../categorires/categories.service';
import { TypeMovementEnum } from '../../interfaces/movements.interface';
import { InvestmentServices } from '../../../../investments/investment.service';
import { MovementsService } from '../../movemets.service';
import { ToastrService } from 'ngx-toastr';

@Component({
  selector: 'app-button-new-movement',
  standalone: true,
  template: `
    <button
      type="button"
      class="rounded-lg px-1 py-1 p-0 m-0 text-sm font-semibold text-white transition hover:bg-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-400 focus:ring-offset-2"
      (click)="openModal()"
    >
      <svg class="w-5 h-5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
        <path stroke-linecap="round" stroke-linejoin="round" d="M12 4v16m8-8H4"></path>
      </svg>
    </button>
  `,
})
export class ButtonNewMovementComponent {
  private modalService = inject(ModalService);
  private financialPageService = inject(FinancialPageService);
  private balanceService = inject(BalancesServices);
  private categoryService = inject(CategoriesService);
  private investmentService = inject(InvestmentServices);
  private movementsService = inject(MovementsService);
  private toastr = inject(ToastrService);

  pageId = input.required<string>();
  categoryId = input.required<string>();

  async openModal() {
    const modal = this.modalService.open(CreateMovementComponent, {
      pageId: this.pageId(),
      categoryId: this.categoryId(),
    });

    const result: {
      success?: boolean;
      typeMovement?: TypeMovementEnum;
      movementId?: string;
      isPay?: boolean;
    } | { success: false } | undefined = (await modal.afterClosed()) as {
      success?: boolean;
      typeMovement?: TypeMovementEnum;
      movementId?: string;
      isPay?: boolean;
    } | { success: false } | undefined;

    if (result && result.success) {
      this.financialPageService.emitPageFinancialDate();
      this.categoryService.emitCategoryDate();
      this.balanceService.refreshBalance();

      if (result.typeMovement === TypeMovementEnum.INVESTMENT && result.isPay === true && result.movementId) {
        const isReady = await this.investmentService.prepareInvestmentMovementForPayment(result.movementId);
        if (!isReady) return;

        this.movementsService.updateMovement(
          { isPay: true, typeMovement: TypeMovementEnum.INVESTMENT },
          this.pageId(),
          this.categoryId(),
          result.movementId,
        ).subscribe({
          next: () => {
            this.financialPageService.emitPageFinancialDate();
            this.categoryService.emitCategoryDate();
            this.balanceService.refreshBalance();
            this.investmentService.refreshInvestments();
          },
          error: (error) => this.toastr.error(
            error.error?.message ?? 'Investment was saved, but the movement could not be marked as paid.',
          ),
        });
      }
    }
  }
}