/*
  Warnings:

  - You are about to drop the column `movements_investment_id` on the `movements` table. All the data in the column will be lost.
  - A unique constraint covering the columns `[movement_id]` on the table `movements_investment_accounts` will be added. If there are existing duplicate values, this will fail.

*/
-- DropForeignKey
ALTER TABLE "movements" DROP CONSTRAINT "movements_movements_investment_id_fkey";

-- AlterTable
ALTER TABLE "movements" DROP COLUMN "movements_investment_id";

-- CreateIndex
CREATE UNIQUE INDEX "movements_investment_accounts_movement_id_key" ON "movements_investment_accounts"("movement_id");

-- AddForeignKey
ALTER TABLE "movements_investment_accounts" ADD CONSTRAINT "movements_investment_accounts_movement_id_fkey" FOREIGN KEY ("movement_id") REFERENCES "movements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
