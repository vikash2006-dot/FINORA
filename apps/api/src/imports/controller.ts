import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { z } from "zod";
import { AuthGuard, CurrentIdentity, Identity } from "../auth/auth";
import { JsonBody } from "../common/openapi";
import { parse } from "../common/validation";
import { keySchema } from "../finance/domain";
import { review, revision } from "./domain";
import { mappingSchema, uploadLimit } from "./parser";
import { Imports } from "./service";

const upload = z.strictObject({
  accountId: z.uuid(),
  name: z.string().min(1).max(255),
  content: z.string().max(4 * Math.ceil(uploadLimit / 3)),
});
const revisionBody = z.strictObject({ revision });
const approve = revisionBody.extend({
  confirmed: z.literal(true),
  acknowledge: z.boolean().default(false),
  previewToken: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
});
const reverse = revisionBody.extend({ confirmed: z.literal(true) });
const map = revisionBody.extend({ mapping: mappingSchema });
const password = revisionBody.extend({ password: z.string().min(1).max(128) });
const edit = review.extend({ revision });
const bulk = revisionBody.extend({
  ids: z.array(z.uuid()).min(1).max(1000),
  decision: z.enum(["approved", "rejected"]),
});
const id = (value: string) => parse(z.uuid(), value);

@ApiTags("Statement imports")
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller("imports")
export class ImportController {
  constructor(private readonly imports: Imports) {}
  @Get()
  list(@CurrentIdentity() who: Identity, @Query("page") page?: string) {
    const index = parse(
      z.coerce.number().int().positive().max(10000).default(1),
      page,
    );
    return this.imports.owned(who, (tx, userId) =>
      tx.statementImport.findMany({
        where: { userId },
        omit: { document: true, userId: true },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (index - 1) * 25,
        take: 25,
      }),
    );
  }
  @Post()
  @JsonBody(upload)
  create(@CurrentIdentity() who: Identity, @Body() body: unknown) {
    const data = parse(upload, body);
    return this.imports.upload(who, data.accountId, data.name, data.content);
  }
  @Get(":id/status")
  status(@CurrentIdentity() who: Identity, @Param("id") job: string) {
    return this.imports.owned(who, (tx, owner) =>
      this.imports.job(tx, owner, id(job)),
    );
  }
  @Get([
    ":id",
    ":id/transactions",
    ":id/duplicates",
    ":id/reconciliation",
    ":id/reversal-preview",
  ])
  detail(
    @CurrentIdentity() who: Identity,
    @Param("id") job: string,
    @Query("page") page?: string,
  ) {
    const index = parse(
      z.coerce.number().int().positive().max(100).default(1),
      page,
    );
    return this.imports.owned(who, (tx, owner) =>
      this.imports.details(tx, owner, id(job), index),
    );
  }
  @Get(":id/confirmation-preview")
  preview(@CurrentIdentity() who: Identity, @Param("id") job: string) {
    return this.imports.owned(who, (tx, owner) =>
      this.imports.preview(tx, owner, id(job)),
    );
  }
  @Post(":id/mapping")
  @JsonBody(map)
  map(
    @CurrentIdentity() who: Identity,
    @Param("id") job: string,
    @Body() body: unknown,
  ) {
    const input = parse(map, body);
    return this.imports.process(who, id(job), input.revision, {
      mapping: input.mapping,
    });
  }
  @Post(":id/password")
  @JsonBody(password)
  password(
    @CurrentIdentity() who: Identity,
    @Param("id") job: string,
    @Body() body: unknown,
  ) {
    const input = parse(password, body);
    return this.imports.process(who, id(job), input.revision, {
      password: input.password,
    });
  }
  @Post(":id/retry")
  @JsonBody(revisionBody)
  retry(
    @CurrentIdentity() who: Identity,
    @Param("id") job: string,
    @Body() body: unknown,
  ) {
    return this.imports.process(
      who,
      id(job),
      parse(revisionBody, body).revision,
    );
  }
  @Patch(":id/transactions/:rowId")
  @JsonBody(edit)
  edit(
    @CurrentIdentity() who: Identity,
    @Param("id") job: string,
    @Param("rowId") row: string,
    @Body() body: unknown,
  ) {
    const { revision, ...data } = parse(edit, body);
    return this.imports.owned(who, (tx, owner) =>
      this.imports.edit(tx, owner, id(job), id(row), revision, data),
    );
  }
  @Post(":id/transactions/bulk-review")
  @JsonBody(bulk)
  bulk(
    @CurrentIdentity() who: Identity,
    @Param("id") job: string,
    @Body() body: unknown,
  ) {
    const data = parse(bulk, body);
    return this.imports.owned(who, (tx, owner) =>
      this.imports.bulk(
        tx,
        owner,
        id(job),
        data.revision,
        data.ids,
        data.decision,
      ),
    );
  }
  @Post(":id/confirm")
  @JsonBody(approve)
  confirm(
    @CurrentIdentity() who: Identity,
    @Param("id") job: string,
    @Headers("idempotency-key") key: string,
    @Body() body: unknown,
  ) {
    const data = parse(approve, body);
    return this.imports.owned(who, (tx, owner) =>
      this.imports.confirm(
        tx,
        owner,
        id(job),
        data.revision,
        parse(keySchema, key),
        data.acknowledge,
        data.previewToken,
      ),
    );
  }
  @Post(":id/reverse")
  @JsonBody(reverse)
  reverse(
    @CurrentIdentity() who: Identity,
    @Param("id") job: string,
    @Headers("idempotency-key") key: string,
    @Body() body: unknown,
  ) {
    const data = parse(reverse, body);
    return this.imports.owned(who, (tx, owner) =>
      this.imports.reverse(
        tx,
        owner,
        id(job),
        data.revision,
        parse(keySchema, key),
      ),
    );
  }
  @Post(":id/cancel")
  @JsonBody(revisionBody)
  cancel(
    @CurrentIdentity() who: Identity,
    @Param("id") job: string,
    @Body() body: unknown,
  ) {
    return this.discard(who, job, body, true);
  }
  @Delete(":id/document")
  @JsonBody(revisionBody)
  delete(
    @CurrentIdentity() who: Identity,
    @Param("id") job: string,
    @Body() body: unknown,
  ) {
    return this.discard(who, job, body, false);
  }
  private discard(who: Identity, job: string, body: unknown, cancel: boolean) {
    return this.imports.owned(who, (tx, owner) =>
      this.imports.discard(
        tx,
        owner,
        id(job),
        parse(revisionBody, body).revision,
        cancel,
      ),
    );
  }
}
