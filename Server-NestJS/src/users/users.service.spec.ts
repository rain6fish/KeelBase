// SPDX-License-Identifier: Apache-2.0

import { Test, TestingModule } from '@nestjs/testing';
import { NotFoundException, ConflictException, BadRequestException } from '@nestjs/common';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as bcrypt from 'bcrypt';
import { UsersService } from './users.service';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { EncryptionService } from '../common/utils/encryption';
import { CacheService } from '../common/cache/cache.service';
import { UploadSignService } from '../upload/upload-sign.service';
import { User, UserRole } from '../common/entities/user.entity';
import { maskEmail, maskPhone } from '../common/utils/mask';

describe('UsersService', () => {
  let service: UsersService;
  let usersRepository: Repository<User>;

  const mockUser: User = {
    id: 1,
    username: 'testuser',
    email: 'test@example.com',
    password: 'hashed_password',
    role: 'user' as any,
    nickname: 'Test User',
    firstName: 'Test',
    lastName: 'User',
    phone: null as any,
    dateOfBirth: null as any,
    bio: null as any,
    avatarUrl: null as any,
    provider: null as any,
    providerId: null as any,
    loginAttempts: 0,
    lockedUntil: null as any,
    phoneVerified: false,
    emailVerified: false,
    mfaEnabled: false,
    mustChangePassword: false,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  const mockRepository = {
    findOne: jest.fn(),
    create: jest.fn(),
    save: jest.fn(),
    findAndCount: jest.fn(),
    count: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UsersService,
        { provide: getRepositoryToken(User), useValue: mockRepository },
        {
          provide: EncryptionService,
          useValue: {
            encrypt: jest.fn((v: string) => `enc:${v}`),
            decrypt: jest.fn((v: string) => (v.startsWith('enc:') ? v.slice(4) : v)),
            hmac: jest.fn((v: string) => `hmac:${v}`),
          },
        },
        {
          provide: CacheService,
          useValue: {
            get: jest.fn().mockResolvedValue(undefined),
            set: jest.fn().mockResolvedValue(undefined),
            delete: jest.fn().mockResolvedValue(undefined),
            delByPrefix: jest.fn().mockResolvedValue(undefined),
          },
        },
        { provide: UploadSignService, useClass: UploadSignService },
      ],
    }).compile();

    service = module.get<UsersService>(UsersService);
    jest.clearAllMocks();
  });

  // ─── Create ────────────────────────────────────────────────────────────────

  describe('create', () => {
    const dto: CreateUserDto = {
      username: 'newuser',
      email: 'new@example.com',
      password: 'Password1',
      nickname: 'NewUser',
      firstName: 'New',
      lastName: 'User',
    };

    it('should create a new user', async () => {
      mockRepository.findOne.mockResolvedValue(null);
      mockRepository.create.mockReturnValue(mockUser);
      mockRepository.save.mockResolvedValue(mockUser);

      const result = await service.create(dto);

      expect(result.username).toBe('testuser');
      expect((result as any).password).toBeUndefined();
    });

    it('should throw ConflictException for duplicate username', async () => {
      mockRepository.findOne.mockResolvedValue(mockUser);

      await expect(service.create(dto)).rejects.toMatchObject({ errorCode: 'USERNAME_ALREADY_EXISTS' });
    });

    it('should throw ConflictException for duplicate email', async () => {
      mockRepository.findOne
        .mockResolvedValueOnce(null)  // username check passes
        .mockResolvedValueOnce(mockUser); // email check fails

      await expect(service.create(dto)).rejects.toMatchObject({ errorCode: 'EMAIL_ALREADY_EXISTS' });
    });
  });

  // ─── Find All ──────────────────────────────────────────────────────────────

  describe('findAll', () => {
    it('should return paginated users without sensitive fields', async () => {
      mockRepository.findAndCount.mockResolvedValue([[mockUser], 1]);

      const result = await service.findAll(1, 20, 'createdAt', 'desc');

      expect(result.items).toHaveLength(1);
      expect(result.total).toBe(1);
      expect(result.page).toBe(1);
      expect((result.items[0] as any).password).toBeUndefined();
    });

    it('should apply pagination correctly', async () => {
      mockRepository.findAndCount.mockResolvedValue([[], 0]);

      await service.findAll(2, 10, 'createdAt', 'asc');

      expect(mockRepository.findAndCount).toHaveBeenCalledWith({
        skip: 10,
        take: 10,
        order: { createdAt: 'asc' },
      });
    });
  });

  describe('searchUsers', () => {
    it('should return only public fields for matching users', async () => {
      mockRepository.findAndCount.mockResolvedValue([
        [{
          ...mockUser,
          email: 'secret@example.com',
          phone: 'enc:+8613800138000',
          role: 'admin',
        }],
        1,
      ]);

      const result = await service.searchUsers('alex', 1, 10);

      expect(result.total).toBe(1);
      expect(result.items[0]).toEqual({
        id: mockUser.id,
        username: mockUser.username,
        nickname: mockUser.nickname,
        avatarUrl: mockUser.avatarUrl,
      });
      // 私有字段不泄露
      expect((result.items[0] as any).email).toBeUndefined();
      expect((result.items[0] as any).phone).toBeUndefined();
      expect((result.items[0] as any).role).toBeUndefined();
    });

    it('存量行带过期旧签名 ⇒ 读侧剥签重签（CR-21 stage C 读侧自愈）', async () => {
      const uploadSign = (service as any).uploadSign as UploadSignService;
      const legacy = uploadSign.signUrl('/uploads/legacy.png', -1); // 旧式库存值：签名已过期
      mockRepository.findAndCount.mockResolvedValue([[{ ...mockUser, avatarUrl: legacy }], 1]);

      const result = await service.searchUsers('alex', 1, 10);

      const fresh = result.items[0].avatarUrl as string;
      expect(fresh).not.toBe(legacy); // 不是那条过期串
      expect(fresh.startsWith('/uploads/legacy.png?e=')).toBe(true);
      const [, q] = fresh.split('?');
      const params = new URLSearchParams(q);
      expect(uploadSign.verify('/uploads/legacy.png', params.get('e')!, params.get('s')!)).toBe(true);
    });

    it('should match username and nickname with LIKE', async () => {
      mockRepository.findAndCount.mockResolvedValue([[], 0]);

      await service.searchUsers('nick', 1, 5);

      const args = mockRepository.findAndCount.mock.calls[0][0];
      expect(args.where).toBeInstanceOf(Array);
      expect(args.where).toHaveLength(2);
      expect(args.skip).toBe(0);
      expect(args.take).toBe(5);
    });
  });

  // ─── Find One ──────────────────────────────────────────────────────────────

  describe('findOne', () => {
    it('should return a user without sensitive fields', async () => {
      mockRepository.findOne.mockResolvedValue(mockUser);

      const result = await service.findOne(1);

      expect(result.username).toBe('testuser');
      expect((result as any).password).toBeUndefined();
    });

    it('returns from cache on second call (no repo hit)', async () => {
      const cache = (service as any).cacheService;
      cache.get.mockResolvedValueOnce(undefined); // first: miss
      cache.get.mockResolvedValueOnce({ username: 'cached' }); // second: hit
      mockRepository.findOne.mockResolvedValue(mockUser);

      await service.findOne(1);
      const second = await service.findOne(1);

      expect(second.username).toBe('cached');
      expect(mockRepository.findOne).toHaveBeenCalledTimes(1);
    });

    it('CR-21：存量行带过期旧签名 ⇒ findOne 返回新签名，且不回写实体', async () => {
      const uploadSign = (service as any).uploadSign as UploadSignService;
      const legacy = uploadSign.signUrl('/uploads/avatar.png', -1); // 旧式库存值：签名已过期
      const stored = { ...mockUser, avatarUrl: legacy };
      mockRepository.findOne.mockResolvedValue(stored);

      const result = await service.findOne(1);

      const fresh = result.avatarUrl as string;
      expect(fresh).not.toBe(legacy);
      expect(fresh.startsWith('/uploads/avatar.png?e=')).toBe(true);
      const params = new URLSearchParams(fresh.split('?')[1]);
      expect(uploadSign.verify('/uploads/avatar.png', params.get('e')!, params.get('s')!)).toBe(true);
      expect(stored.avatarUrl).toBe(legacy); // 签名只进响应副本，绝不回写
    });

    it('CR-21：绝对 URL（第三方头像 / S3 预签名）原样返回，不重签', async () => {
      const absolute = 'https://thirdwx.qlogo.cn/mmopen/abc/132';
      mockRepository.findOne.mockResolvedValue({ ...mockUser, avatarUrl: absolute });

      const result = await service.findOne(1);

      expect(result.avatarUrl).toBe(absolute);
    });

    it('CR-21：签名与 UPLOAD_REQUIRE_SIGN 无关（关闭模式下响应照样签名，取用行为不变）', async () => {
      const before = process.env.UPLOAD_REQUIRE_SIGN;
      delete process.env.UPLOAD_REQUIRE_SIGN;
      try {
        mockRepository.findOne.mockResolvedValue({ ...mockUser, avatarUrl: '/uploads/avatar.png' });

        const result = await service.findOne(1);

        expect(result.avatarUrl).toContain('/uploads/avatar.png?e=');
      } finally {
        if (before === undefined) delete process.env.UPLOAD_REQUIRE_SIGN;
        else process.env.UPLOAD_REQUIRE_SIGN = before;
      }
    });

    it('should throw NotFoundException if user does not exist', async () => {
      mockRepository.findOne.mockResolvedValue(null);

      await expect(service.findOne(999)).rejects.toThrow(NotFoundException);
    });

    it('管理端视图（isAdmin）不返回凭证类字段（phoneHash / resetTokenHash / emailVerificationCode）', async () => {
      mockRepository.findOne.mockResolvedValue({
        ...mockUser,
        phone: 'enc:13800138000',
        phoneHash: 'hmac:13800138000',
        resetTokenHash: 'reset-hash',
        resetTokenExpiresAt: new Date(),
        emailVerificationCode: '123456',
        emailVerificationExpiresAt: new Date(),
      });

      const result = (await service.findOne(1, true)) as any;

      expect(result.phoneHash).toBeUndefined();
      expect(result.resetTokenHash).toBeUndefined();
      expect(result.resetTokenExpiresAt).toBeUndefined();
      expect(result.emailVerificationCode).toBeUndefined();
      expect(result.emailVerificationExpiresAt).toBeUndefined();
      // 掩码照旧（识别用字段保留，隐私字段以掩码出现）
      expect(result.email).toBe(maskEmail('test@example.com'));
      expect(result.phone).toBe(maskPhone('13800138000'));
    });
  });

  // ─── Update ────────────────────────────────────────────────────────────────

  describe('update', () => {
    const dto: UpdateUserDto = {
      nickname: 'UpdatedNick',
      firstName: 'Updated',
    };

    it('should update user fields', async () => {
      mockRepository.findOne.mockResolvedValue(mockUser);
      mockRepository.save.mockResolvedValue({ ...mockUser, nickname: 'UpdatedNick' });

      const result = await service.update(1, dto);

      expect(result.nickname).toBe('UpdatedNick');
      // 更新后清缓存
      expect((service as any).cacheService.delete).toHaveBeenCalledWith('user:1');
    });

    it('should throw NotFoundException if user does not exist', async () => {
      mockRepository.findOne.mockResolvedValue(null);

      await expect(service.update(999, dto)).rejects.toThrow(NotFoundException);
    });

    it('should throw ConflictException for duplicate email', async () => {
      mockRepository.findOne
        .mockResolvedValueOnce(mockUser)  // find the user to update
        .mockResolvedValueOnce({ ...mockUser, id: 2 }); // another user has this email

      const emailDto: UpdateUserDto = { email: 'taken@example.com' };
      await expect(service.update(1, emailDto)).rejects.toThrow(ConflictException);
    });

    it('update 改手机号：同步写 phoneHash + 唯一性通过', async () => {
      const userCopy = { ...mockUser, phone: 'enc:old', phoneHash: 'oldhash' };
      mockRepository.findOne
        .mockResolvedValueOnce(userCopy)  // find the user to update
        .mockResolvedValueOnce(null);     // 唯一性检查：新号码未占用
      mockRepository.save.mockImplementation((u: any) => Promise.resolve(u));

      await service.update(1, { phone: '13800138000' } as UpdateUserDto);

      const saved = mockRepository.save.mock.calls[0][0];
      expect(saved.phone).toBe('enc:13800138000');
      expect(saved.phoneHash).toBe('hmac:13800138000'); // 与 bindPhone 一致
    });

    it('update 改手机号：号码已被他人占用 → 409', async () => {
      mockRepository.findOne
        .mockResolvedValueOnce({ ...mockUser, phone: 'enc:old', phoneHash: 'oldhash' }) // find user
        .mockResolvedValueOnce({ ...mockUser, id: 2 }); // 他人占用该号码
      await expect(service.update(1, { phone: '13800138000' } as UpdateUserDto)).rejects.toThrow(ConflictException);
    });

    it('update 改 email：重置 emailVerified=false（防绕过 requireVerifiedEmail 门，HS-2）', async () => {
      mockRepository.findOne
        .mockResolvedValueOnce({ ...mockUser, email: 'old@example.com', emailVerified: true }) // find user
        .mockResolvedValueOnce(null); // 新邮箱未占用
      mockRepository.save.mockImplementation((u: any) => Promise.resolve(u));

      await service.update(1, { email: 'new@example.com' } as UpdateUserDto);

      const saved = mockRepository.save.mock.calls[0][0];
      expect(saved.email).toBe('new@example.com');
      expect(saved.emailVerified).toBe(false);
    });

    it('update email 不变：不重置 emailVerified', async () => {
      mockRepository.findOne
        .mockResolvedValueOnce({ ...mockUser, email: 'same@example.com', emailVerified: true }) // find user
        .mockResolvedValueOnce({ ...mockUser, id: 1 }); // 同邮箱查到自己
      mockRepository.save.mockImplementation((u: any) => Promise.resolve(u));

      await service.update(1, { email: 'same@example.com' } as UpdateUserDto);

      const saved = mockRepository.save.mock.calls[0][0];
      expect(saved.emailVerified).toBe(true);
    });

    it('update 回传「当前邮箱的掩码」→ 视为未变更：不写库、不重置 emailVerified（脱敏回写防护）', async () => {
      const userCopy = { ...mockUser, email: 'alice@example.com', emailVerified: true };
      mockRepository.findOne.mockResolvedValue(userCopy); // 只有一次 find：不得触发唯一性查询
      mockRepository.save.mockImplementation((u: any) => Promise.resolve(u));

      await service.update(1, { email: maskEmail('alice@example.com') } as UpdateUserDto);

      const saved = mockRepository.save.mock.calls[0][0];
      expect(saved.email).toBe('alice@example.com'); // 掩码没有被当成真值写进去
      expect(saved.emailVerified).toBe(true); // 也没被判成「换邮箱」
      expect(mockRepository.findOne).toHaveBeenCalledTimes(1);
    });

    it('update 回传「当前手机号的掩码」→ 视为未变更：phone 与 phoneHash 都保持原值', async () => {
      const userCopy = { ...mockUser, phone: 'enc:13800138000', phoneHash: 'hmac:13800138000' };
      mockRepository.findOne.mockResolvedValue(userCopy);
      mockRepository.save.mockImplementation((u: any) => Promise.resolve(u));

      await service.update(1, { phone: maskPhone('13800138000') } as UpdateUserDto);

      const saved = mockRepository.save.mock.calls[0][0];
      expect(saved.phone).toBe('enc:13800138000'); // 掩码没有覆盖真值
      expect(saved.phoneHash).toBe('hmac:13800138000'); // 手机号登录用的哈希也没被改坏
      expect(mockRepository.findOne).toHaveBeenCalledTimes(1);
    });

    it('should rehash password when provided', async () => {
      const originalPassword = mockUser.password;
      const userCopy = { ...mockUser };
      mockRepository.findOne.mockResolvedValue(userCopy);
      mockRepository.save.mockImplementation((user: any) => Promise.resolve(user));

      const passwordDto: UpdateUserDto = { password: 'NewPass123' };
      await service.update(1, passwordDto);

      // save should have been called with a user whose password was updated
      const savedUser = mockRepository.save.mock.calls[0][0];
      expect(savedUser.password).not.toBe('NewPass123'); // should be hashed
      expect(savedUser.password).not.toBe(originalPassword); // should be different from original
    });
  });

  // ─── Remove ────────────────────────────────────────────────────────────────

  describe('remove', () => {
    it('should delete user and return void', async () => {
      mockRepository.count.mockResolvedValue(2); // not the last admin
      mockRepository.delete.mockResolvedValue({ affected: 1, raw: {} } as any);

      await expect(service.remove(1)).resolves.toBeUndefined();
    });

    it('should throw NotFoundException if user does not exist', async () => {
      mockRepository.count.mockResolvedValue(2);
      mockRepository.delete.mockResolvedValue({ affected: 0, raw: {} } as any);

      await expect(service.remove(999)).rejects.toThrow(NotFoundException);
    });

    it('should reject deleting the last admin', async () => {
      const adminUser = { ...mockUser, id: 5, role: 'admin' as any };
      mockRepository.count.mockResolvedValue(1); // only one admin
      mockRepository.findOne.mockResolvedValue(adminUser);

      await expect(service.remove(5)).rejects.toThrow(BadRequestException);
    });
  });

  // ─── Update Role ──────────────────────────────────────────────────────────

  describe('updateRole', () => {
    it('should update a user role', async () => {
      mockRepository.findOne.mockResolvedValue(mockUser);
      mockRepository.save.mockImplementation((u: any) => Promise.resolve({ ...u, role: 'admin' }));

      const result = await service.updateRole(1, UserRole.ADMIN);

      expect(result.role).toBe(UserRole.ADMIN);
      expect((result as any).password).toBeUndefined();
    });

    it('should throw NotFoundException if user does not exist', async () => {
      mockRepository.findOne.mockResolvedValue(null);

      await expect(service.updateRole(999, UserRole.ADMIN)).rejects.toThrow(NotFoundException);
    });

    it('should reject demoting the last admin', async () => {
      const adminUser = { ...mockUser, id: 5, role: 'admin' as any };
      mockRepository.findOne.mockResolvedValue(adminUser);
      mockRepository.count.mockResolvedValue(1); // only one admin

      await expect(service.updateRole(5, UserRole.USER)).rejects.toThrow(BadRequestException);
    });
  });

  it('update 更新 email 成功（本人可用同一邮箱）', async () => {
    const userCopy = { ...mockUser };
    mockRepository.findOne
      .mockResolvedValueOnce(userCopy) // find user to update
      .mockResolvedValueOnce({ ...mockUser, id: 1 }); // 同一用户占邮箱 → 不冲突
    mockRepository.save.mockImplementation(async (u: any) => u);
    const result = await service.update(1, { email: 'same@example.com' } as any);
    expect(result.email).toBe('same@example.com');
    expect(mockRepository.save).toHaveBeenCalledWith(expect.objectContaining({ email: 'same@example.com' }));
  });

  it('update avatarUrl：客户端回传带签名的 URL ⇒ 入库为裸引用（CR-21 stage C）', async () => {
    const uploadSign = (service as any).uploadSign as UploadSignService;
    const atUpload = uploadSign.signUrl('/uploads/avatar.png'); // /uploads/avatar.png?e=..&s=..
    expect(atUpload).toContain('?e=');
    expect(atUpload).toContain('&s=');

    mockRepository.findOne.mockResolvedValue({ ...mockUser });
    mockRepository.save.mockImplementation((u: any) => Promise.resolve(u));

    await service.update(1, { avatarUrl: atUpload } as UpdateUserDto);

    const saved = mockRepository.save.mock.calls[0][0];
    expect(saved.avatarUrl).toBe('/uploads/avatar.png'); // 签名 query 已被剥掉，存的是裸引用
  });

  it('update 回包：头像是新签名、库里仍是裸引用（CR-21 读侧补签）', async () => {
    const uploadSign = (service as any).uploadSign as UploadSignService;
    const atUpload = uploadSign.signUrl('/uploads/avatar.png', -1); // 客户端回传的旧签名
    mockRepository.findOne.mockResolvedValue({ ...mockUser });
    mockRepository.save.mockImplementation((u: any) => Promise.resolve(u));

    const result = await service.update(1, { avatarUrl: atUpload } as UpdateUserDto);

    const saved = mockRepository.save.mock.calls[0][0];
    expect(saved.avatarUrl).toBe('/uploads/avatar.png');
    const fresh = result.avatarUrl as string;
    expect(fresh).not.toBe(atUpload);
    expect(fresh.startsWith('/uploads/avatar.png?e=')).toBe(true);
    const params = new URLSearchParams(fresh.split('?')[1]);
    expect(uploadSign.verify('/uploads/avatar.png', params.get('e')!, params.get('s')!)).toBe(true);
  });

  it('update avatarUrl：裸引用 / 绝对 URL 原样入库（不误伤 S3）', async () => {
    mockRepository.save.mockImplementation((u: any) => Promise.resolve(u));

    mockRepository.findOne.mockResolvedValue({ ...mockUser });
    await service.update(1, { avatarUrl: '/uploads/plain.png' } as UpdateUserDto);
    expect(mockRepository.save.mock.calls[0][0].avatarUrl).toBe('/uploads/plain.png');

    mockRepository.findOne.mockResolvedValue({ ...mockUser });
    await service.update(1, { avatarUrl: 'https://cdn.example.com/x.png?X-Amz-Signature=deadbeef' } as UpdateUserDto);
    expect(mockRepository.save.mock.calls[1][0].avatarUrl).toBe(
      'https://cdn.example.com/x.png?X-Amz-Signature=deadbeef',
    );
  });

  it('forceChangePassword 标记需改密（WEB-FRONT-4）', async () => {
    mockRepository.findOne.mockResolvedValue(mockUser);
    mockRepository.update.mockResolvedValue({ affected: 1 });
    const result = await service.forceChangePassword(1);
    expect(result).toEqual({ flagged: true });
    expect(mockRepository.update).toHaveBeenCalledWith(1, { mustChangePassword: true });
  });

  it('forceChangePassword 用户不存在 → NotFound', async () => {
    mockRepository.findOne.mockResolvedValue(null);
    await expect(service.forceChangePassword(999)).rejects.toThrow(NotFoundException);
  });

  it('sanitizeUser 解密 phone（密文还原明文）', async () => {
    const userWithPhone = { ...mockUser, phone: 'enc:13800138000' };
    const result = (service as any).sanitizeUser(userWithPhone);
    expect(result.phone).toBe('13800138000');
    expect(result.password).toBeUndefined();
  });
});
