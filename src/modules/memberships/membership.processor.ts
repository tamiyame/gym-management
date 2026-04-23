import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { SuspensionsService, MEMBERSHIP_QUEUE } from './suspensions.service';

interface AutoResumeJob {
  suspensionId: string;
  membershipId: string;
}

@Processor(MEMBERSHIP_QUEUE)
export class MembershipProcessor extends WorkerHost {
  private readonly logger = new Logger(MembershipProcessor.name);

  constructor(private readonly suspensions: SuspensionsService) {
    super();
  }

  async process(job: Job<AutoResumeJob>) {
    if (job.name === 'auto-resume') {
      this.logger.log(`Auto-resume for membership ${job.data.membershipId}`);
      await this.suspensions.autoResume(job.data.membershipId);
    }
  }
}
