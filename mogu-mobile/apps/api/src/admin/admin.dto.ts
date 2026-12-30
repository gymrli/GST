import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString } from 'class-validator';

const trim = ({ value }: { value: unknown }) => String(value == null ? '' : value).trim();

/**
 * 管理员登录
 * 凭证复用主系统后台账号（client_service.users），因此不需要在移动端设置密码。
 */
export class AdminLoginDto {
  /** 员工工号，如 emp944917 */
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: '请选择管理员' })
  employeeId!: string;

  /** 主系统后台账号的密码 */
  @IsString()
  @IsNotEmpty({ message: '请输入密码' })
  password!: string;
}
