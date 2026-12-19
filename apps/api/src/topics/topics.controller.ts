import { Controller, Get, Inject } from '@nestjs/common';
import { Public } from '../auth/auth.guard.js';
import { DATABASE_SERVICE } from '../config/tokens.js';
import type { DatabaseService } from '../database/database.service.js';

interface TopicRow {
  id: string;
  slug: string;
  label: string;
  discipline: string;
  parent_id: string | null;
}

export interface TopicDto {
  id: string;
  slug: string;
  label: string;
  discipline: string;
  parentId: string | null;
}

const SELECT_TOPICS_SQL = `
  SELECT id, slug, label, discipline, parent_id
  FROM topics
  ORDER BY discipline ASC, label ASC
`;

@Controller('topics')
export class TopicsController {
  public constructor(@Inject(DATABASE_SERVICE) private readonly database: DatabaseService) {}

  @Public()
  @Get()
  public async listTopics(): Promise<{ data: TopicDto[] }> {
    const result = await this.database.query<TopicRow>(SELECT_TOPICS_SQL);
    return {
      data: result.rows.map((row) => ({
        id: row.id,
        slug: row.slug,
        label: row.label,
        discipline: row.discipline,
        parentId: row.parent_id,
      })),
    };
  }
}
