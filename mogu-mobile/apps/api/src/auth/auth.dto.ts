import { Transform } from 'class-transformer';
import { IsNotEmpty, IsOptional, IsString, Length, Matches } from 'class-validator';

const upper = ({ value }: { value: unknown }) =>
  String(value == null ? '' : value)
    .replace(/\s/g, '')
    .toUpperCase();

export class RegisterDto {
  /** 部门 key（lr_p1…）或 employees.department 原值 */
  @IsString()
  @IsNotEmpty({ message: '请选择部门' })
  department!: string;

  @Transform(upper)
  @Matches(/^\d{17}[\dX]$/, { message: '身份证号码格式不正确（18 位，尾号 X 请用大写）' })
  idCard!: string;

  @IsString()
  @Length(6, 32, { message: '密码长度需 6-32 位' })
  password!: string;

  @IsString()
  @Length(6, 32, { message: '密码长度需 6-32 位' })
  confirmPassword!: string;

  @IsString()
  @IsNotEmpty({ message: '缺少设备标识' })
  deviceId!: string;

  @IsOptional()
  @IsString()
  platform?: string;

  @IsOptional()
  @IsString()
  deviceModel?: string;
}

export class LoginDto {
  @Transform(upper)
  @Matches(/^\d{17}[\dX]$/, { message: '身份证号码格式不正确（18 位，尾号 X 请用大写）' })
  idCard!: string;

  @IsString()
  @IsNotEmpty({ message: '请输入密码' })
  password!: string;

  @IsString()
  @IsNotEmpty({ message: '缺少设备标识' })
  deviceId!: string;

  @IsOptional()
  @IsString()
  platform?: string;

  @IsOptional()
  @IsString()
  deviceModel?: string;
}

export class CheckIdCardDto {
  @IsString()
  @IsNotEmpty()
  department!: string;

  @Transform(upper)
  @Matches(/^\d{17}[\dX]$/, { message: '身份证号码格式不正确（18 位，尾号 X 请用大写）' })
  idCard!: string;
}

export class ChangePasswordDto {
  @IsString()
  @IsNotEmpty({ message: '请输入原密码' })
  oldPassword!: string;

  @IsString()
  @Length(6, 32, { message: '新密码长度需 6-32 位' })
  newPassword!: string;

  @IsString()
  @Length(6, 32, { message: '新密码长度需 6-32 位' })
  confirmPassword!: string;
}
