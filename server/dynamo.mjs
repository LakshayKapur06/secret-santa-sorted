import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, QueryCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';

export class DynamoStore {
  constructor(table) {
    this.table = table;
    this.client = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
      marshallOptions: { removeUndefinedValues: true },
    });
  }

  async get(pk, sk) {
    return (await this.client.send(new GetCommand({
      TableName: this.table, Key: { pk, sk }, ConsistentRead: true,
    }))).Item;
  }

  async query(pk, prefix, limit = Infinity, after) {
    const items = [];
    let cursor = after ? { pk, sk: after } : undefined;
    do {
      const page = await this.client.send(new QueryCommand({
        TableName: this.table, KeyConditionExpression: 'pk = :pk AND begins_with(sk, :prefix)',
        ExpressionAttributeValues: { ':pk': pk, ':prefix': prefix }, ConsistentRead: true,
        ScanIndexForward: false, Limit: Number.isFinite(limit) ? limit - items.length : undefined, ExclusiveStartKey: cursor,
      }));
      items.push(...page.Items ?? []);
      cursor = page.LastEvaluatedKey;
    } while (cursor && items.length < limit);
    return items;
  }

  async due(queue, cutoff, limit) {
    const page = await this.client.send(new QueryCommand({
      TableName: this.table, IndexName: 'ScheduledWork',
      KeyConditionExpression: '#queue = :queue AND due <= :now',
      ExpressionAttributeNames: { '#queue': 'queue' },
      ExpressionAttributeValues: { ':queue': queue, ':now': cutoff }, Limit: limit,
    }));
    const items = await Promise.all((page.Items ?? []).map(({ pk, sk }) => this.get(pk, sk)));
    return items.filter(item => item?.queue === queue && item.due <= cutoff);
  }

  async write(operations) {
    const TransactItems = operations.map(({ item, expected, remove }) => {
      const condition = expected === null ? { ConditionExpression: 'attribute_not_exists(pk)' } :
        typeof expected === 'number' ? { ConditionExpression: 'rev = :rev', ExpressionAttributeValues: { ':rev': expected } } : {};
      return remove
        ? { Delete: { TableName: this.table, Key: { pk: item.pk, sk: item.sk }, ...condition } }
        : { Put: { TableName: this.table, Item: item, ...condition } };
    });
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        await this.client.send(new TransactWriteCommand({ TransactItems }));
        return true;
      } catch (error) {
        if (error.name !== 'TransactionCanceledException') throw error;
        const codes = (error.CancellationReasons ?? []).map(reason => reason.Code);
        if (codes.includes('ConditionalCheckFailed')) return false;
        if (!codes.includes('TransactionConflict') || attempt === 3) throw error;
        await new Promise(resolve => setTimeout(resolve, 20 * (attempt + 1) + Math.random() * 40));
      }
    }
  }
}
