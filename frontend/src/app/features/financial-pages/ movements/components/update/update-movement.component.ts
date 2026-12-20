import { Component, computed, inject, OnInit, signal } from "@angular/core";
import { MovementsService } from "../../movemets.service";
import { FormBuilder, FormsModule, ReactiveFormsModule, Validators } from "@angular/forms";
import { ToastrService } from "ngx-toastr";
import { MODAL_REF, ModalRef } from "../../../../../shared/services/modal.service";
import { ModalMovementData, TypeMovementEnum, UpdateMovementInterface } from "../../interfaces/movements.interface";
import { HttpErrorResponse } from "@angular/common/http";
import { MODAL_DATA } from "../../../../../shared/tokens/modal-data.token";
import { FinancialInstitutionsResponse } from "../../../../financial-institutions/interfaces/financial-institutions";
import { OptionsFinancialInstitutuionComponent } from "../../../../financial-institutions/components/options-institutions.component";
import { InvestmentServices } from "../../../../investments/investment.service";

@Component({
    selector: 'app-update-movement',
    imports: [FormsModule,ReactiveFormsModule,OptionsFinancialInstitutuionComponent],
    standalone: true,
    templateUrl: './update-modal.comoponent.html'
})
export class UpdateMovementComponent implements OnInit {
    private movementService = inject(MovementsService)
    private toastr = inject(ToastrService)
    private modalRef = inject(MODAL_REF) as ModalRef<boolean>
    private modalData = inject(MODAL_DATA) as ModalMovementData
    private fb = inject(FormBuilder)
    private investmentService = inject(InvestmentServices)

    isLoading = signal<boolean>(false)
    messageError = signal<string | null>(null)
    filePut = signal<File | null>(null)
    currentReceiptUrl = signal<string | null>(null)

    readonly movement = computed(() => this.modalData.movement ?? null)
    readonly movementId = computed(() => this.modalData.id ?? this.movement()?.id ?? '')
    readonly pageId = computed(() => this.modalData.pageId ?? '')
    readonly categoryId = computed(()=> this.modalData.categoryId ?? '')
    readonly financialInstitutions = signal<FinancialInstitutionsResponse[]>([]);

    readonly typeOptions = [
    { value: TypeMovementEnum.INCOME, label: 'Income' },
    { value: TypeMovementEnum.EXPENSE, label: 'Expense' },
    { value: TypeMovementEnum.SAVING, label: 'Savings' },
    { value: TypeMovementEnum.INVESTMENT, label: 'Investment' },
  ];

    formUpdate = this.fb.group({
        name: [''],
        description: [''],
        date: [new Date().toISOString().slice(0, 10)],
        typeMovement: [TypeMovementEnum.EXPENSE, [Validators.required]],
        institutionFinancialId: [null as string | null],
        amount: [0],
        isPay: [false]
    })

    ngOnInit(): void {
        const movement = this.movement();
        if (movement) {
            this.currentReceiptUrl.set(movement.receipUrl ?? null);
            this.formUpdate.patchValue({
                name: movement.name ?? '',
                description: movement.description ?? '',
                date: movement.date ? new Date(movement.date).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10),
                typeMovement: movement.typeMovement ?? TypeMovementEnum.EXPENSE,
                institutionFinancialId: movement.institutionFinancial?.id ?? null,
                amount: movement.amount ?? 0,
                isPay: movement.isPay ?? false,
            });
        }
    }
    private handleSuccess(): void {
    this.isLoading.set(false);
    this.toastr.success('Movement updated successfully');
    this.modalRef.close(true);
  }

  private handleError(err: HttpErrorResponse): void {
    this.isLoading.set(false);
    this.messageError.set(err.error?.message ?? 'Could not update the movement.');
    this.toastr.error('Could not update the movement');
  }
   onFileSelected(event: Event): void {
        const input = event.target as HTMLInputElement;
        const file = input.files?.[0] ?? null;
        this.filePut.set(file);
        if (file) {
            const reader = new FileReader();
            reader.onload = () => this.currentReceiptUrl.set(String(reader.result ?? null));
            reader.readAsDataURL(file);
        } else {
            this.currentReceiptUrl.set(this.movement()?.receipUrl ?? null);
        }
    }
    onCancel (): void{
        this.modalRef.close(false)
    }


  async onSubmit(): Promise<void> {
    if (this.formUpdate.invalid) return;

    const rawValue = this.formUpdate.getRawValue();
    const currentMovement = this.movement();
    const nextType = rawValue.typeMovement as TypeMovementEnum;
    if (
      rawValue.isPay === true &&
      nextType === TypeMovementEnum.INVESTMENT &&
      (!currentMovement?.isPay || currentMovement.typeMovement !== TypeMovementEnum.INVESTMENT)
    ) {
      const isReady = await this.investmentService.prepareInvestmentMovementForPayment(this.movementId());
      if (!isReady) return;
    }

    this.isLoading.set(true);
    const payload: UpdateMovementInterface = {
      ...rawValue,
      typeMovement: nextType,
      amount: rawValue.amount ?? null,
      isPay: rawValue.isPay ?? null,
    };

    const file = this.filePut();

    this.movementService.updateMovement(
      payload,
      this.pageId(),
      this.categoryId(),
      this.movementId(),
      file ?? undefined,
    ).subscribe({
      next: () => this.handleSuccess(),
      error: (err: HttpErrorResponse) => this.handleError(err)
    });
  }

}