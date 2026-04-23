import { PrismaClient, UserRole, PlanType, ClassType } from '@prisma/client';
import * as bcrypt from 'bcrypt';

const prisma = new PrismaClient();

async function main() {
  const adminPassword = await bcrypt.hash('admin123!', 10);
  await prisma.user.upsert({
    where: { email: 'admin@gym.local' },
    update: {},
    create: {
      email: 'admin@gym.local',
      passwordHash: adminPassword,
      role: UserRole.ADMIN,
    },
  });

  await prisma.plan.createMany({
    data: [
      {
        name: '月卡',
        type: PlanType.TIME_BASED,
        price: 2000,
        durationDays: 30,
        allowedClassTypes: [ClassType.LARGE_GROUP],
        cancelDeadlineHours: 12,
      },
      {
        name: '季票',
        type: PlanType.TIME_BASED,
        price: 5400,
        durationDays: 90,
        allowedClassTypes: [ClassType.LARGE_GROUP],
      },
      {
        name: '10 次卡',
        type: PlanType.SESSION_BASED,
        price: 3000,
        durationDays: 180,
        sessionCount: 10,
        allowedClassTypes: [ClassType.SMALL_GROUP],
      },
      {
        name: 'PT 10 堂',
        type: PlanType.PT_PACKAGE,
        price: 18000,
        durationDays: 180,
        sessionCount: 10,
        allowedClassTypes: [ClassType.ONE_ON_ONE],
        cancelDeadlineHours: 24,
      },
    ],
    skipDuplicates: true,
  });

  await prisma.classTemplate.createMany({
    data: [
      {
        name: '一對一個人訓練',
        classType: ClassType.ONE_ON_ONE,
        defaultCapacity: 1,
        durationMinutes: 60,
        requiredPlanTypes: [PlanType.PT_PACKAGE],
      },
      {
        name: '小班肌力訓練',
        classType: ClassType.SMALL_GROUP,
        defaultCapacity: 6,
        durationMinutes: 60,
        requiredPlanTypes: [PlanType.SESSION_BASED, PlanType.GROUP_PACKAGE],
      },
      {
        name: '團體有氧',
        classType: ClassType.LARGE_GROUP,
        defaultCapacity: 20,
        durationMinutes: 45,
        requiredPlanTypes: [PlanType.TIME_BASED],
      },
    ],
    skipDuplicates: true,
  });

  console.log('✓ Seed completed');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
