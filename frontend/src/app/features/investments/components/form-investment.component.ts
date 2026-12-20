import { Component, inject } from "@angular/core";
import { FormBuilder, FormGroup, ReactiveFormsModule, Validators } from "@angular/forms";
import { InvestmentServices } from "../investment.service"; 
import { ToastrService } from "ngx-toastr";
import { InvestmentType, InvestmentHorizon, TransactionType } from "../interfaces/investment.interface";
import { CommonModule } from "@angular/common";
import { OrchestadorInvestmentInterface } from "../interfaces/investment.interface";
import { MODAL_DATA } from "../../../shared/tokens/modal-data.token";
import { MODAL_REF, ModalRef } from "../../../shared/services/modal.service";
import { FinancialPageService } from "../../financial-pages/fin-page/financial-pages.service";

@Component({
    selector: 'app-form-investment',
    standalone: true,
    imports: [CommonModule, ReactiveFormsModule],
    templateUrl: './form-investment.component.html',
})
export class FormInvestmentConponent {
    private readonly investmentService = inject(InvestmentServices);
    private readonly toastr = inject(ToastrService);
    private readonly fb = inject(FormBuilder);
    private readonly modalData = inject(MODAL_DATA, { optional: true }) as { movementId?: string; pageId?: string; requiredForPayment?: boolean } | null;
    private readonly modalRef = inject(MODAL_REF, { optional: true }) as ModalRef<boolean> | null;
    private readonly financialPageService = inject(FinancialPageService);

    investmentTypes = Object.values(InvestmentType);
    investmentHorizons = Object.values(InvestmentHorizon);
    transactionTypes = Object.values(TransactionType);

    readonly InvestmentType = InvestmentType;
    readonly requiredForPayment = this.modalData?.requiredForPayment === true;

    form: FormGroup = this.fb.group({
        type: ['', Validators.required],

        createInvestment: this.fb.group({
            name: ['', Validators.required],
            horizon: ['', Validators.required],
            goal: [0, [Validators.required, Validators.min(0)]]
        }),

        createMovementInvestment: this.fb.group({
            movementId: [this.modalData?.movementId ?? '', [Validators.required]],
            type: ['', Validators.required]
        }),

        createInvestmentCategoryFixed: this.fb.group({
            name: [''],
            feePaied: [0],
            fee: [0],
            interest: [0]
        })
    });

    constructor() {
        const movementId = this.modalData?.movementId;
        if (movementId) {
            this.form.get('createMovementInvestment')?.get('movementId')?.setValue(movementId);
        }

        this.form.get('type')?.valueChanges.subscribe((selectedType) => {
            this.applyTypeSpecificValidation(selectedType);
        });

        this.applyTypeSpecificValidation(this.form.get('type')?.value);
    }

    onSubmit() {
        this.createInvestmen();
    }

    onCancel(): void {
        if (this.modalData?.requiredForPayment) {
            this.toastr.info('Complete the investment details before marking this movement as paid.');
            return;
        }
        this.modalRef?.close(false);
    }

    private applyTypeSpecificValidation(selectedType: InvestmentType | string): void {
        const fixedGroup = this.form.get('createInvestmentCategoryFixed');

        if (
            selectedType === InvestmentType.CDT ||
            selectedType === InvestmentType.REAL_STATE ||
            selectedType === InvestmentType.LOAN
        ) {
            fixedGroup?.get('name')?.setValidators([Validators.required]);
            fixedGroup?.get('interest')?.setValidators([Validators.required]);
        } else {
            fixedGroup?.get('name')?.clearValidators();
            fixedGroup?.get('interest')?.clearValidators();
        }

        fixedGroup?.updateValueAndValidity();
    }

    private createInvestmen(){
        const rawValue = this.form.getRawValue();
        const selectedType = rawValue.type as InvestmentType | undefined;
        const createInvestment = rawValue.createInvestment;
        const movementInvestment = rawValue.createMovementInvestment;
        const fixedValue = rawValue.createInvestmentCategoryFixed ?? {};

        const isFixedType = selectedType === InvestmentType.CDT || selectedType === InvestmentType.REAL_STATE || selectedType === InvestmentType.LOAN;
        const hasRequiredMainFields = !!selectedType
            && !!createInvestment?.name
            && createInvestment?.horizon !== ''
            && createInvestment?.horizon !== null
            && createInvestment?.horizon !== undefined
            && Number(createInvestment?.goal ?? 0) >= 0;
        const hasRequiredMoveFields = !!movementInvestment?.type && !!movementInvestment?.movementId;
        const hasRequiredFixedFields = !isFixedType || (!!fixedValue.name && fixedValue.interest !== null && fixedValue.interest !== undefined && Number(fixedValue.interest) >= 0);

        if (!hasRequiredMainFields || !hasRequiredMoveFields || !hasRequiredFixedFields) {
            this.toastr.error('Please complete all required fields');
            this.form.markAllAsTouched();
            return;
        }

        const movementId = rawValue.createMovementInvestment?.movementId;

        if (!movementId) {
            this.toastr.error('The investment movement is missing.');
            return;
        }

        type ExtendedInvestmentPayload = OrchestadorInvestmentInterface & {
            createInvestmentCategoryVaraible?: unknown;
            createInvestmentCategoryFixed?: unknown;
        };

        const createInvestmentPayload = {
            ...rawValue.createInvestment,
            type: rawValue.type,
        };

        const payload: ExtendedInvestmentPayload = {
            type: rawValue.type,
            createInvestment: createInvestmentPayload,
            createMovementInvestment: {
                movementId,
                type: rawValue.createMovementInvestment.type,
            },
        };

        if (
            rawValue.type === InvestmentType.CDT ||
            rawValue.type === InvestmentType.REAL_STATE ||
            rawValue.type === InvestmentType.LOAN
        ) {
            payload['createInvestmentCategoryFixed'] = rawValue.createInvestmentCategoryFixed;
        }

        this.investmentService.createInvestement(payload).subscribe({
            next: () => {
                this.toastr.success('Investment successfully created');
                this.financialPageService.emitPageFinancialDate();
                this.form.reset();
                this.modalRef?.close(true);
            },
            error: (err) => {
                this.toastr.error(err.error?.message || 'An error occurred');
            }
        });
    }
}