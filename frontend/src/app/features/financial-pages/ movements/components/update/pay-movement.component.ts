import { Component, inject, input, signal } from '@angular/core';
import { ToastrService } from 'ngx-toastr';
import { MovementResponseInterface, TypeMovementEnum } from '../../interfaces/movements.interface';
import { CategoriesJoinResponseInterface } from '../../../categorires/interface/categorie.interface';
import { MovementToggleService } from './movement-toggle.service';
import { BalancesServices } from '../../../../balances/balances.service';
import { FinancialPageService } from '../../../fin-page/financial-pages.service';
import { CategoriesService } from '../../../categorires/categories.service';
import { InvestmentServices } from '../../../../investments/investment.service';
import { HttpErrorResponse } from '@angular/common/http';

@Component({
  selector: 'app-toggle-pay-movement',
  standalone: true,
  template: `
    <label class="switch">
      <input
        type="checkbox"
        [checked]="movement()?.isPay"
        (change)="toggleMovementPaid($event)"
      />
      <span class="slider round"></span>
    </label>
  `,
})
export class TogglePayMovementComponent {
  private toastr = inject(ToastrService);
  private movementToggleService = inject(MovementToggleService);
  private balanceService = inject(BalancesServices);
  private financialPageService = inject(FinancialPageService);
  private categoryService = inject(CategoriesService);
  private investmentService = inject(InvestmentServices);

  isLoading = input<boolean>(false);
  readonly movement = input<MovementResponseInterface | null>(null);
  readonly pageId = input<string>('');
  readonly categoryId = input<string>('');
  readonly categoryDate = input<CategoriesJoinResponseInterface[] | null>(null);

  async toggleMovementPaid(event: Event): Promise<void> {
    const movement = this.movement();
    if (!movement) return;

    const checked = (event.target as HTMLInputElement).checked;

    if (checked && movement.typeMovement === TypeMovementEnum.INVESTMENT) {
      const isReady = await this.investmentService.prepareInvestmentMovementForPayment(movement.id);
      if (!isReady) {
        (event.target as HTMLInputElement).checked = false;
        return;
      }
    }

    this.movementToggleService.togglePaid(movement, checked, this.pageId(), this.categoryId()).subscribe({
      next: () => {
        const updatedCategories = this.movementToggleService.applyPaidToggleToCategory(
          this.categoryDate(),
          movement.id,
          checked,
        );

        console.log('updated categories', updatedCategories);
        this.financialPageService.emitPageFinancialDate();
        this.categoryService.emitCategoryDate();
        this.balanceService.refreshBalance();
        this.investmentService.refreshInvestments();

        this.toastr.success(checked ? 'Movement marked as paid' : 'Movement marked as unpaid');
      },
      error: (error: HttpErrorResponse) => {
        this.toastr.error(error.error?.message ?? 'Could not update the movement status');
        (event.target as HTMLInputElement).checked = !checked;
      },
    });
  }
}