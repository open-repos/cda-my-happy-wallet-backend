import { Prisma } from "@prisma/client";
import { lockReconciliationOwner } from "../reconciliation/infrastructure/reconciliationLocks";
import { ErrorException,ErrorCode }  from "./../../utils/errors/";
import { toPrismaErrorException } from "../../utils/errors/prismaError.error";
// On va utiliser notre ORM pour modifier notre BDD (couche de persistence)
//script "générale" utilisable par notre service lié aux Users
import { createUserProps } from "../../utils/validators/register.validator";
import { IMailer } from "./mail/Mailer.interface";
import { createMailer } from "./mail/MailerFactory";
import { IUserRepository } from "./userRepository.interface";

export class UserRepo implements IUserRepository {
  private entities: any;
  private emailExist: boolean;
  private resetTokenExist: boolean;
  private isVerified:boolean;
  private mailer: IMailer;

  constructor(entities: any, mailer: IMailer = createMailer()) {
    this.entities = entities;
    this.mailer = mailer;
  }

  public async create(userProps: createUserProps) {
    return this.entities.$transaction(async (transaction: Prisma.TransactionClient) => {
      const templates = await transaction.operationCategoryTemplate.findMany({
        where: { active: true },
        orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
      });

      if (templates.length === 0) {
        throw new Error("Operation category templates are not initialized");
      }

      const categoryData = (template: (typeof templates)[number]) => ({
        name: template.name,
        color: template.color,
        icon: template.icon,
        fixedKind: template.fixedKind,
      });
      const roots = templates.filter((template) => template.parentId == null);
      const children = templates.filter((template) => template.parentId != null);
      const user = await transaction.utilisateur.create({
        data: {
          email: userProps.email,
          password: userProps.password,
          firstname: userProps.firstname,
          lastname: userProps.lastname,
          operationCategories: {
            create: roots.map((template) => ({
              ...categoryData(template),
              template: { connect: { id: template.id } },
            })),
          },
        },
      });

      if (children.length > 0) {
        const categories = await transaction.operationCategory.findMany({
          where: { userId: user.id },
          select: { id: true, templateId: true },
        });
        const rootIds = new Map(
          categories.map(({ templateId, id }) => [templateId, id])
        );
        await transaction.operationCategory.createMany({
          data: children.map((template) => {
            const parentId = rootIds.get(template.parentId);
            if (parentId === undefined) {
              throw new Error("Missing root operation category template");
            }
            return {
              ...categoryData(template),
              userId: user.id,
              templateId: template.id,
              parentId,
            };
          }),
        });
      }
      return user;
    });
  }

  public async delete(email: string, userId: number) {
    // MySQL checks RESTRICT immediately, even during user cascades. Remove
    // category references and descendants in dependency order before the account.
    return this.entities.$transaction(async (tx: Prisma.TransactionClient) => {
      const user = await tx.utilisateur.findFirst({ where: { id: userId, email }, select: { id: true } });
      if (!user) return { count: 0 };
      await lockReconciliationOwner(tx, userId);
      await tx.reconciliationLink.deleteMany({ where: { userId } });
      await tx.reconciliationOccurrence.deleteMany({ where: { userId } });
      await tx.budgetEnvelope.deleteMany({ where: { userId } });
      await tx.operationFixe.deleteMany({ where: { userId } });
      await tx.oneOffOperationRecord.deleteMany({ where: { userId } });
      await tx.operationCategory.deleteMany({
        where: { userId, parentId: { not: null } },
      });
      return tx.utilisateur.deleteMany({ where: { id: userId, email } });
    });
  }
  public async resetPassword(email: string, resetToken:string, resetTokenExpiration:Date) {
    const UserEntity = this.entities.utilisateur;

      const user = await UserEntity.findUnique({
        where: { email: email },
      }).catch((error:unknown) => {throw toPrismaErrorException(error,"Account email not found , you can register")});

      const result = await UserEntity.update({
        where: {
          id: user.id,
        },
        data: {
          resetToken: resetToken,
          resetTokenExpiration:resetTokenExpiration ,
        },
      }).catch((error:unknown) => {throw toPrismaErrorException(error)});
      
      return result
      // return {
      //   success: true,
      //   message: `ResetToken successfully added`,
      // };
  }

  public async newPassword(newpassword: string, resetToken: string) {
    const UserEntity = this.entities.utilisateur;
    const users = await UserEntity.findMany({
      where: {
        resetToken: resetToken,
        resetTokenExpiration: {
          gte: new Date() /* Includes time offset for UTC */,
        },
      },
      select: { id: true },
      take: 2,
    })

    if (users.length !== 1) {
      throw new ErrorException(ErrorCode.Unauthorized)
    }

    return this.entities.$transaction(async (transaction: any) => {
      const resultUpdate = await transaction.utilisateur.updateMany({
        where: {
          id: users[0].id,
          resetToken: resetToken,
          resetTokenExpiration: {
            gte: new Date(),
          },
        },
        data: {
          password: newpassword,
          resetToken: null,
          resetTokenExpiration: null,
        },
      });

      if (resultUpdate.count !== 1) {
        throw new ErrorException(ErrorCode.Unauthorized)
      }

      // Sessions opened with the former password must not survive the change.
      await transaction.refreshSession.updateMany({
        where: { userId: users[0].id, revokedAt: null },
        data: { revokedAt: new Date() },
      });

      return resultUpdate
    });
    // return { success: true, message: `New password created` };
  }

  public async confirmRegistration(id: string, email: string): Promise<boolean> {
    const UserEntity = this.entities.utilisateur;
    const result = await UserEntity.updateMany({
        where: {
          id: parseInt(id),
          email,
          verified: false,
        },
        data: {
          verified: true,
        },
      });
    return result.count === 1
  }

  public async exists(email: string): Promise<boolean> {
    const UserEntity = this.entities.utilisateur;

    // console.log('email dans findUnique', email)
    const result = await UserEntity.findUnique({ where: { email: email } });

    if (result === null) {
      this.emailExist = false;
    } else {
      this.emailExist = true;
    }
    return this.emailExist;
  }

  public async getUserByEmail(email: string) {
    const UserEntity = this.entities.utilisateur;

    const result = await UserEntity.findUnique({ where: { email: email } });

    return result;
  }
  public async getUserById(id: number) {
    const UserEntity = this.entities.utilisateur;

    const result = await UserEntity.findUnique({ where: { id: id } });

    return result;
  }

  public async hasValidResetToken(resetToken: string) {
    const UserEntity = this.entities.utilisateur;

    const count = await UserEntity.count({
      where: {
        resetToken: resetToken,
        resetTokenExpiration: {
          gte: new Date(),
        },
      },
    });
    this.resetTokenExist = count === 1;
    return this.resetTokenExist;
  }


  public async isUserAccountVerified(email: string) {
    const UserEntity = this.entities.utilisateur;

    const result = await UserEntity.findUnique({ where: { email: email } });
    if (result === null) {
      this.isVerified = false;
    } else {
      this.isVerified = result.verified;
    }
    return this.isVerified;
  }

  public async sendMail(email: string, subject: string, text: string) {
    return this.mailer.sendMail(email, subject, text);
  }

}
